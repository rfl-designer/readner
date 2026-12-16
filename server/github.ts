import type {
  FileStatus,
  PullDetail,
  PullFile,
  PullSummary,
  RepoListing,
  RepoRef,
  ReviewComment,
  SubmitReviewRequest,
} from "../shared/types.js";
import { HttpError, type CodeHit, type DirEntry, type PullProvider } from "./provider.js";

const API = "https://api.github.com";

type Json = any; // respostas da API do GitHub; mapeadas logo abaixo

export class GitHubProvider implements PullProvider {
  private statsCache = new Map<string, Pick<PullSummary, "additions" | "deletions" | "changedFiles" | "comments">>();
  private viewerCache?: { login: string; avatar: string };

  constructor(private token: string) {}

  private async raw(path: string, init: RequestInit & { accept?: string } = {}): Promise<Response> {
    const { accept, ...rest } = init;
    const res = await fetch(path.startsWith("http") ? path : API + path, {
      ...rest,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: accept ?? "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "readner",
        ...(rest.body ? { "Content-Type": "application/json" } : {}),
        ...(rest.headers as Record<string, string> | undefined),
      },
    });
    return res;
  }

  private async fail(res: Response): Promise<never> {
    let message = res.statusText;
    try {
      const body = (await res.json()) as Json;
      message = body.message ?? message;
      if (Array.isArray(body.errors) && body.errors.length) {
        message += ": " + body.errors.map((e: Json) => (typeof e === "string" ? e : (e.message ?? JSON.stringify(e)))).join("; ");
      }
    } catch {
      /* corpo sem JSON */
    }
    if (res.status === 401) message = "Token do GitHub inválido ou expirado. " + message;
    if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") message = "Limite de requisições do GitHub atingido.";
    throw new HttpError(res.status, message);
  }

  private async json<T = Json>(path: string, init: RequestInit & { accept?: string } = {}): Promise<T> {
    const res = await this.raw(path, init);
    if (!res.ok) await this.fail(res);
    return (await res.json()) as T;
  }

  private async paginate<T = Json>(path: string, maxPages = 10): Promise<T[]> {
    const out: T[] = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; page <= maxPages; page++) {
      const items = await this.json<T[]>(`${path}${sep}per_page=100&page=${page}`);
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  async viewer() {
    if (!this.viewerCache) {
      const u = await this.json("/user");
      this.viewerCache = { login: u.login, avatar: u.avatar_url };
    }
    return this.viewerCache;
  }

  async listRepos(): Promise<RepoListing> {
    const [own, orgList] = await Promise.allSettled([
      this.paginate("/user/repos?sort=pushed&affiliation=owner,collaborator,organization_member", 5),
      this.paginate("/user/orgs", 3),
    ]);
    if (own.status === "rejected") throw own.reason;

    const warnings: string[] = [];
    let orgs: string[] = [];
    if (orgList.status === "fulfilled") orgs = orgList.value.map((o: Json) => o.login);
    else warnings.push(`Não consegui listar suas organizações: ${errText(orgList.reason)}${ORG_HINT}`);

    const byName = new Map<string, RepoRef>();
    for (const r of own.value) if (usable(r)) byName.set(r.full_name, mapRepo(r));

    // Cada organização é buscada à parte. Uma que falhe (SSO, permissão) não derruba as outras.
    const results = await Promise.allSettled(orgs.map((o) => this.listOrgRepos(o)));
    results.forEach((r, i) => {
      if (r.status === "fulfilled") for (const repo of r.value) byName.set(repo.fullName, repo);
      else warnings.push(`${orgs[i]}: ${errText(r.reason)}${ORG_HINT}`);
    });

    return { repos: [...byName.values()], orgs: orgs.sort((a, b) => a.localeCompare(b)), warnings };
  }

  async listOrgRepos(org: string): Promise<RepoRef[]> {
    const repos = await this.paginate(`/orgs/${encodeURIComponent(org)}/repos?type=all&sort=pushed`, 5);
    return repos.filter(usable).map(mapRepo);
  }

  async listOpenPulls(repo: string): Promise<PullSummary[]> {
    const pulls = await this.paginate(`/repos/${repo}/pulls?state=open&sort=updated&direction=desc`, 3);
    const out: PullSummary[] = [];
    // Detalhes (linhas +/-) exigem uma chamada por PR. Limita a concorrência.
    const queue = [...pulls];
    const workers = Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const p = queue.shift()!;
        const key = `${repo}#${p.number}@${p.updated_at}`;
        let stats = this.statsCache.get(key);
        if (!stats) {
          try {
            const d = await this.json(`/repos/${repo}/pulls/${p.number}`);
            stats = {
              additions: d.additions,
              deletions: d.deletions,
              changedFiles: d.changed_files,
              comments: (d.comments ?? 0) + (d.review_comments ?? 0),
            };
            this.statsCache.set(key, stats);
          } catch {
            stats = { additions: null, deletions: null, changedFiles: null, comments: null };
          }
        }
        out.push({
          repo,
          number: p.number,
          title: p.title,
          author: p.user?.login ?? "ghost",
          authorAvatar: p.user?.avatar_url ?? "",
          draft: !!p.draft,
          headRef: p.head.ref,
          baseRef: p.base.ref,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          url: p.html_url,
          labels: (p.labels ?? []).map((l: Json) => ({ name: l.name, color: l.color })),
          hasGraph: false,
          ...stats,
        });
      }
    });
    await Promise.all(workers);
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getPull(repo: string, number: number): Promise<PullDetail> {
    const [pr, rawFiles, rawComments, me] = await Promise.all([
      this.json(`/repos/${repo}/pulls/${number}`),
      this.paginate(`/repos/${repo}/pulls/${number}/files`, 30),
      this.paginate(`/repos/${repo}/pulls/${number}/comments`, 10),
      this.viewer().catch(() => ({ login: "", avatar: "" })),
    ]);
    const files: PullFile[] = rawFiles.map((f) => ({
      path: f.filename,
      previousPath: f.previous_filename,
      status: f.status as FileStatus,
      additions: f.additions,
      deletions: f.deletions,
      patch: f.patch,
    }));
    return {
      repo,
      number,
      title: pr.title,
      body: pr.body ?? "",
      author: pr.user?.login ?? "ghost",
      authorAvatar: pr.user?.avatar_url ?? "",
      draft: !!pr.draft,
      state: pr.merged ? "merged" : pr.state,
      headRef: pr.head.ref,
      baseRef: pr.base.ref,
      headSha: pr.head.sha,
      baseSha: pr.base.sha,
      url: pr.html_url,
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changed_files,
      files,
      comments: rawComments.map(mapComment),
      viewer: me.login,
    };
  }

  async getFile(repo: string, path: string, ref: string): Promise<string | null> {
    const res = await this.raw(`/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, {
      accept: "application/vnd.github.raw+json",
    });
    if (res.status === 404) return null;
    if (!res.ok) await this.fail(res);
    return await res.text();
  }

  async listDir(repo: string, path: string, ref: string): Promise<DirEntry[] | null> {
    const res = await this.raw(`/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`);
    if (res.status === 404) return null;
    if (!res.ok) await this.fail(res);
    const body = (await res.json()) as Json;
    if (!Array.isArray(body)) return null;
    return body.map((e) => ({ name: e.name, path: e.path, type: e.type === "dir" ? "dir" : "file" }));
  }

  async searchCode(repo: string, query: string): Promise<CodeHit[]> {
    const q = encodeURIComponent(`${query} repo:${repo}`);
    const body = await this.json(`/search/code?q=${q}&per_page=10`, { accept: "application/vnd.github.text-match+json" });
    return (body.items ?? []).map((it: Json) => ({
      path: it.path,
      fragment: (it.text_matches ?? []).map((m: Json) => m.fragment).join("\n---\n").slice(0, 600),
    }));
  }

  async submitReview(repo: string, number: number, req: SubmitReviewRequest): Promise<{ url: string }> {
    const body = {
      commit_id: req.headSha,
      event: req.event,
      body: req.body || undefined,
      comments: req.comments.map((c) => ({ path: c.path, line: c.line, side: c.side, body: c.body })),
    };
    const r = await this.json(`/repos/${repo}/pulls/${number}/reviews`, { method: "POST", body: JSON.stringify(body) });
    return { url: r.html_url };
  }

  async reply(repo: string, number: number, commentId: number, body: string): Promise<ReviewComment> {
    const c = await this.json(`/repos/${repo}/pulls/${number}/comments/${commentId}/replies`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    return mapComment(c);
  }
}

const ORG_HINT = " Se a organização usa SSO, autorize o token em GitHub → Settings → Tokens → Configure SSO.";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const usable = (r: Json) => !r.archived && !r.disabled;
const mapRepo = (r: Json): RepoRef => ({
  fullName: r.full_name,
  private: r.private,
  description: r.description,
  pushedAt: r.pushed_at,
  defaultBranch: r.default_branch,
});

function encodePath(p: string): string {
  return p.split("/").map(encodeURIComponent).join("/");
}

function mapComment(c: Json): ReviewComment {
  return {
    id: c.id,
    path: c.path,
    line: c.line ?? null,
    side: c.side === "LEFT" ? "LEFT" : "RIGHT",
    body: c.body,
    author: c.user?.login ?? "ghost",
    authorAvatar: c.user?.avatar_url ?? "",
    createdAt: c.created_at,
    inReplyToId: c.in_reply_to_id ?? null,
    url: c.html_url,
    outdated: c.line == null && c.position == null,
  };
}
