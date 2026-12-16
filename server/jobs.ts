import { randomUUID } from "node:crypto";
import type { AnalysisEvent, AnalysisJob, StoredGraph } from "../shared/types.js";

interface Entry {
  job: AnalysisJob;
  key: string;
  startedAt: number;
}

const jobs = new Map<string, Entry>();
const TTL_MS = 60 * 60 * 1000;

function sweep() {
  const now = Date.now();
  for (const [id, e] of jobs) if (e.job.status !== "running" && now - e.startedAt > TTL_MS) jobs.delete(id);
}

/** Inicia (ou reaproveita) o job de uma PR. `run` recebe o emissor de eventos. */
export function startJob(
  key: string,
  run: (emit: (type: AnalysisEvent["type"], text: string) => void) => Promise<StoredGraph>,
): AnalysisJob {
  sweep();
  for (const e of jobs.values()) if (e.key === key && e.job.status === "running") return e.job;

  const job: AnalysisJob = { id: randomUUID(), status: "running", events: [] };
  const t0 = Date.now();
  const emit = (type: AnalysisEvent["type"], text: string) => job.events.push({ at: Date.now() - t0, type, text });
  jobs.set(job.id, { job, key, startedAt: t0 });

  run(emit).then(
    (graph) => {
      job.graph = graph;
      job.status = "done";
      emit("done", "Análise concluída");
    },
    (err: unknown) => {
      job.error = err instanceof Error ? err.message : String(err);
      job.status = "error";
      emit("error", job.error);
    },
  );
  return job;
}

export const getJob = (id: string) => jobs.get(id)?.job;
