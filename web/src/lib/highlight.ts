import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const LANGS = { bash, csharp, css, go, java, javascript, json, kotlin, markdown, php, python, ruby, rust, scss, sql, typescript, xml, yaml };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);

const EXT: Record<string, keyof typeof LANGS> = {
  php: "php", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", ts: "typescript", tsx: "typescript",
  py: "python", rb: "ruby", go: "go", java: "java", kt: "kotlin", cs: "csharp", rs: "rust", css: "css", scss: "scss",
  json: "json", yml: "yaml", yaml: "yaml", sql: "sql", sh: "bash", bash: "bash", html: "xml", xml: "xml", vue: "xml",
  svelte: "xml", md: "markdown", blade: "xml",
};

export function languageOf(path: string): keyof typeof LANGS | null {
  const name = path.split("/").pop() ?? "";
  if (name.endsWith(".blade.php")) return "xml";
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return EXT[ext] ?? null;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Realça uma linha. Retorna HTML seguro (hljs escapa o texto). */
export function highlightLine(text: string, lang: keyof typeof LANGS | null): string {
  if (!lang || text.length > 800 || !text.trim()) return escapeHtml(text);
  try {
    return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(text);
  }
}
