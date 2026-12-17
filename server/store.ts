import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import type { StoredGraph } from "../shared/types.js";

export const dataRoot = () => path.resolve(config.dataDir + (config.demo ? "/demo" : ""));

async function writeJson(file: string, value: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2));
  await fs.rename(tmp, file);
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const isRepoName = (s: unknown): s is string => typeof s === "string" && REPO_RE.test(s);

export async function getSelection(): Promise<string[]> {
  const s = await readJson<{ repos: string[] }>(path.join(dataRoot(), "selection.json"));
  return (s?.repos ?? []).filter(isRepoName);
}

export async function setSelection(repos: string[]): Promise<string[]> {
  const clean = [...new Set(repos.filter(isRepoName))].sort();
  await writeJson(path.join(dataRoot(), "selection.json"), { repos: clean });
  return clean;
}

const graphFile = (repo: string, number: number) => path.join(dataRoot(), "graphs", `${repo.replace("/", "__")}__${number}.json`);

export const getGraph = (repo: string, number: number) => readJson<StoredGraph>(graphFile(repo, number));
export const saveGraph = (repo: string, number: number, g: StoredGraph) => writeJson(graphFile(repo, number), g);

export async function graphIndex(): Promise<Set<string>> {
  try {
    const names = await fs.readdir(path.join(dataRoot(), "graphs"));
    return new Set(names.map((n) => n.replace(/\.json$/, "")));
  } catch {
    return new Set();
  }
}
export const graphKey = (repo: string, number: number) => `${repo.replace("/", "__")}__${number}`;
