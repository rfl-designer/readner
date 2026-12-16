import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubProvider } from "./github.js";

const repo = (full_name: string, extra: Record<string, unknown> = {}) => ({
  full_name, private: true, description: null, pushed_at: "2026-01-01T00:00:00Z", default_branch: "main", ...extra,
});

function stubFetch(routes: Record<string, () => { status?: number; body: unknown }>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      const route = routes[path];
      if (!route) return new Response(JSON.stringify({ message: `sem rota ${path}` }), { status: 404 });
      const { status = 200, body } = route();
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("GitHubProvider.listRepos", () => {
  it("junta repositórios pessoais e de todas as organizações, sem duplicar", async () => {
    const calls = stubFetch({
      "/user/repos": () => ({ body: [repo("eu/app"), repo("acme/api"), repo("velho/x", { archived: true })] }),
      "/user/orgs": () => ({ body: [{ login: "acme" }, { login: "globex" }] }),
      "/orgs/acme/repos": () => ({ body: [repo("acme/api"), repo("acme/web")] }),
      "/orgs/globex/repos": () => ({ body: [repo("globex/pay")] }),
    });
    const r = await new GitHubProvider("t").listRepos();
    expect(r.repos.map((x) => x.fullName).sort()).toEqual(["acme/api", "acme/web", "eu/app", "globex/pay"]);
    expect(r.orgs).toEqual(["acme", "globex"]);
    expect(r.warnings).toEqual([]);
    expect(calls).toContain("/orgs/globex/repos");
  });

  it("uma organização com erro vira aviso e não derruba as outras", async () => {
    stubFetch({
      "/user/repos": () => ({ body: [repo("eu/app")] }),
      "/user/orgs": () => ({ body: [{ login: "acme" }, { login: "initech" }] }),
      "/orgs/acme/repos": () => ({ body: [repo("acme/web")] }),
      "/orgs/initech/repos": () => ({ status: 403, body: { message: "Resource protected by organization SAML enforcement." } }),
    });
    const r = await new GitHubProvider("t").listRepos();
    expect(r.repos.map((x) => x.fullName).sort()).toEqual(["acme/web", "eu/app"]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/initech: .*SAML.*Configure SSO/);
  });

  it("falha na lista de organizações vira aviso e mantém os repositórios pessoais", async () => {
    stubFetch({
      "/user/repos": () => ({ body: [repo("eu/app")] }),
      "/user/orgs": () => ({ status: 403, body: { message: "Resource not accessible by personal access token" } }),
    });
    const r = await new GitHubProvider("t").listRepos();
    expect(r.repos).toHaveLength(1);
    expect(r.orgs).toEqual([]);
    expect(r.warnings[0]).toMatch(/organizações/);
  });
});
