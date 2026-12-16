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
  dataDir: env.READNER_DATA_DIR?.trim() || "data",
};
