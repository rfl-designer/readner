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
  dataDir: env.READNER_DATA_DIR?.trim() || "data",
};
