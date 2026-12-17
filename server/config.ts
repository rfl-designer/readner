import "dotenv/config";

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3001),
  host: "127.0.0.1",
  demo: env.DEMO === "1" || env.DEMO === "true",
  githubToken: env.GITHUB_TOKEN?.trim() || "",
  anthropicKey: env.ANTHROPIC_API_KEY?.trim() || "",
  model: env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5",
  effort: (env.ANTHROPIC_EFFORT?.trim() || "high") as "low" | "medium" | "high" | "xhigh" | "max",
  sliceFiles: Number(env.SLICE_FILES) || 40,
  sliceLines: Number(env.SLICE_LINES) || 3000,
  /** URL pela qual o agente acessa o Readner. Padrão: http://127.0.0.1:PORT. */
  publicUrl: env.READNER_PUBLIC_URL?.trim() || "",
  /** Nomes de host extras aceitos no cabeçalho Host (além de localhost, 127.0.0.1 e [::1]). */
  allowedHosts: (env.READNER_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  /** URLs https de retorno (redirect_uri) aceitas além do loopback. Comparação exata. */
  mcpRedirects: (env.READNER_MCP_REDIRECTS ?? "").split(",").map((h) => h.trim()).filter(Boolean),
  /** Login da interface (HTTP Basic). Obrigatório quando o Readner fica exposto (READNER_PUBLIC_URL fora do loopback). */
  uiUser: env.READNER_UI_USER?.trim() || "readner",
  uiPassword: env.READNER_UI_PASSWORD ?? "",
  dataDir: env.READNER_DATA_DIR?.trim() || "data",
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Modo remoto: a URL pública aponta para fora desta máquina. */
export const remote = (() => {
  if (!config.publicUrl) return false;
  try {
    return !LOOPBACK.has(new URL(config.publicUrl).hostname);
  } catch {
    throw new Error("READNER_PUBLIC_URL não é uma URL válida.");
  }
})();
