import type { PullDetail, PullSummary, RepoListing, RepoRef, ReviewComment, SubmitReviewRequest } from "../shared/types.js";

export interface DirEntry {
  name: string;
  path: string;
  type: "file" | "dir";
}

export interface CodeHit {
  path: string;
  fragment: string;
}

/** Tudo que o app precisa de uma "fonte de PRs". Há duas: GitHub e demo. */
export interface PullProvider {
  viewer(): Promise<{ login: string; avatar: string }>;
  /** Repositórios pessoais, de colaboração e de todas as organizações do usuário. */
  listRepos(): Promise<RepoListing>;
  /** Repositórios de uma organização específica (mesmo que não apareça em /user/orgs). */
  listOrgRepos(org: string): Promise<RepoRef[]>;
  listOpenPulls(repo: string): Promise<PullSummary[]>;
  getPull(repo: string, number: number): Promise<PullDetail>;
  /** Conteúdo de texto de um arquivo em um ref. Retorna null se não existe. */
  getFile(repo: string, path: string, ref: string): Promise<string | null>;
  listDir(repo: string, path: string, ref: string): Promise<DirEntry[] | null>;
  searchCode(repo: string, query: string): Promise<CodeHit[]>;
  submitReview(repo: string, number: number, req: SubmitReviewRequest): Promise<{ url: string }>;
  reply(repo: string, number: number, commentId: number, body: string): Promise<ReviewComment>;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
