import type { z } from "zod";
import type { RawGraphSchema } from "../graph.js";
import { MODULES } from "./files-pagamentos.js";

type RawGraph = z.input<typeof RawGraphSchema>;
type RawNode = RawGraph["nodes"][number];
type RawEdge = NonNullable<RawGraph["edges"]>[number];

export interface DemoSlicePlan {
  overview: string;
  slices: { id: string; title: string; summary: string; nodeIds: string[] }[];
}

const SHARED_IDS = ["payment", "ledger"];

/** Grafo completo (modo "grafo único") da PR grande de demonstração. */
export function pagamentosGraph(L: (path: string, re: RegExp) => number): RawGraph {
  const nodes: RawNode[] = [];
  const edges: RawEdge[] = [];

  for (const m of MODULES) {
    const id = (s: string) => `${m.key}_${s}`;
    const N = m.Name;
    const svc = `app/Services/${N}Service.php`;
    nodes.push(
      { id: id("route"), kind: "entrypoint", label: `POST /payments/{payment}/${m.plural}`, summary: `Rota nova, protegida por \`auth:sanctum\` e pelo middleware \`ensure.${m.name}.window\`.`, changed: true, files: [{ path: `routes/api/${m.plural}.php` }], notes: [] },
      { id: id("mw"), kind: "middleware", label: `Ensure${N}Window`, symbol: `Ensure${N}Window::handle`, summary: `Recusa com 422 quando o pagamento passou do prazo (${m.window}). O prazo vem de \`config/payments.php\`.`, changed: true, files: [{ path: `app/Http/Middleware/Ensure${N}Window.php` }, { path: "config/payments.php" }], notes: [] },
      { id: id("req"), kind: "request", label: `Store${N}Request`, symbol: `Store${N}Request::rules`, summary: "Valida `amount_cents` e `reason`. Recebe o `Ledger` no método `rules()` para limitar o valor ao saldo do pagamento.", changed: true, files: [{ path: `app/Http/Requests/Store${N}Request.php` }], notes: [{ severity: "medium", text: "O saldo é lido na validação e o serviço grava depois, sem lock. Dois pedidos ao mesmo tempo passam pelo `max` e somam mais que o saldo.", path: `app/Http/Requests/Store${N}Request.php`, line: L(`app/Http/Requests/Store${N}Request.php`, /balanceFor/) }] },
      { id: id("ctrl"), kind: "controller", label: `${N}Controller`, symbol: `${N}Controller::store`, summary: `Recebe o \`Store${N}Request\` no método e o \`${N}Service\` no construtor. Delega ao serviço e devolve \`${N}Resource\`.`, changed: true, files: [{ path: `app/Http/Controllers/${N}Controller.php` }, { path: `app/Http/Resources/${N}Resource.php` }], notes: [] },
      { id: id("svc"), kind: "service", label: `${N}Service`, symbol: `${N}Service::open`, summary: "Cria o registro, marca o pagamento, lança no livro-razão e dispara o evento, tudo em transação.", changed: true, files: [{ path: svc }], notes: [{ severity: "high", text: "O evento é disparado dentro da transação. O webhook pode sair antes do commit e referenciar um registro que ainda não existe. Dispare após `DB::transaction`.", path: svc, line: L(svc, /::dispatch/) }, ...(m.key === "ref" ? [{ severity: "medium" as const, text: "Dois pedidos ao mesmo tempo passam sem lock e podem somar mais que o valor do pagamento.", path: svc, line: L(svc, /::create/) }] : [])] },
      { id: id("model"), kind: "model", label: N, summary: `Modelo \`${N}\` com relação para \`Payment\`.`, changed: true, files: [{ path: `app/Models/${N}.php` }], notes: [] },
      { id: id("mig"), kind: "database", label: `${m.plural} (tabela)`, summary: `Cria a tabela \`${m.plural}\` com índice em \`status\`.`, changed: true, files: [{ path: `database/migrations/2026_12_1${MODULES.indexOf(m) + 1}_000000_create_${m.plural}_table.php` }], notes: [] },
      { id: id("evt"), kind: "event", label: `${N}Opened`, summary: "Evento disparado ao abrir. Registrado no `EventServiceProvider` (arquivo compartilhado pelas três fatias).", changed: true, files: [{ path: `app/Events/${N}Opened.php` }, { path: "app/Providers/EventServiceProvider.php" }], notes: [] },
      { id: id("lst"), kind: "event", label: `Notify${N}Opened`, summary: "Agenda o webhook com 30 segundos de atraso.", changed: true, files: [{ path: `app/Listeners/Notify${N}Opened.php` }], notes: [] },
      { id: id("job"), kind: "job", label: `Send${N}Webhook`, summary: "Job em fila, 3 tentativas. Envia o registro ao `webhook_url`.", changed: true, files: [{ path: `app/Jobs/Send${N}Webhook.php` }], notes: [{ severity: "low", text: "O webhook não é assinado. Quem recebe não consegue verificar a origem.", path: `app/Jobs/Send${N}Webhook.php`, line: L(`app/Jobs/Send${N}Webhook.php`, /Http::post/) }] },
      { id: id("test"), kind: "test", label: `${N}Test`, summary: "Cobre abertura e recusa fora do prazo.", changed: true, files: [{ path: `tests/Feature/${N}Test.php` }], notes: [] },
    );
    edges.push(
      { source: id("route"), target: id("mw"), label: "passa por", kind: "calls" },
      { source: id("mw"), target: id("ctrl"), label: "chama", kind: "calls" },
      { source: id("req"), target: id("ctrl"), label: "injeta no método", kind: "injects" },
      { source: id("svc"), target: id("ctrl"), label: "injeta no construtor", kind: "injects" },
      // O Ledger é injetado no FormRequest e no serviço, mas não no controller.
      { source: "ledger", target: id("req"), label: "injeta no método", kind: "injects" },
      { source: "ledger", target: id("svc"), label: "injeta no construtor", kind: "injects" },
      { source: id("svc"), target: id("model"), label: "create()", kind: "writes" },
      { source: id("model"), target: id("mig"), label: "tabela", kind: "depends" },
      { source: id("svc"), target: "payment", label: "markAs()", kind: "writes" },
      { source: id("svc"), target: id("evt"), label: "dispara", kind: "dispatches" },
      { source: id("evt"), target: id("lst"), kind: "dispatches" },
      { source: id("lst"), target: id("job"), label: "dispatch + delay", kind: "dispatches" },
      { source: id("route"), target: id("test"), label: "coberto por", kind: "depends" },
    );
  }

  nodes.push(
    { id: "payment", kind: "model", label: "Payment", symbol: "Payment::markAs", summary: "Novo método `markAs()`, usado pelos três serviços.", changed: true, files: [{ path: "app/Models/Payment.php" }], notes: [{ severity: "medium", text: "`forceFill` ignora `$fillable`. Restrinja `$status` a uma lista de valores conhecidos.", path: "app/Models/Payment.php", line: L("app/Models/Payment.php", /forceFill/) }] },
    { id: "ledger", kind: "service", label: "Ledger", symbol: "Ledger::record", summary: "Grava lançamentos em `ledger_entries` e calcula o saldo. Novo e compartilhado pelos três fluxos. É injetado nos `Store*Request` e nos serviços.", changed: true, files: [{ path: "app/Services/Ledger.php" }], notes: [{ severity: "high", text: "Não há chave de idempotência. Um retry da requisição grava o mesmo lançamento duas vezes.", path: "app/Services/Ledger.php", line: L("app/Services/Ledger.php", /insert/) }] },
  );

  return {
    title: "Reembolsos, disputas e conciliação",
    overview:
      "A PR adiciona três fluxos de pós-venda: reembolso, disputa (chargeback) e conciliação. Cada um tem rota, middleware de prazo, serviço, modelo, migração, evento, listener, job de webhook e testes. Os três compartilham `Payment`, `Ledger`, o `EventServiceProvider` e `config/payments.php`.",
    nodes,
    edges,
  };
}

const moduleIds = (key: string) => ["route", "mw", "req", "ctrl", "svc", "model", "mig", "evt", "lst", "job", "test"].map((n) => `${key}_${n}`);

export const PAGAMENTOS_SLICES: DemoSlicePlan = {
  overview:
    "A PR tem 40 arquivos e três fluxos independentes. Cada fatia mostra um fluxo de ponta a ponta. `Payment`, `Ledger`, o `EventServiceProvider` e `config/payments.php` aparecem nas fatias que dependem deles.",
  slices: [
    { id: "reembolso", title: "Reembolso", summary: "O cliente pede o estorno de um pagamento em até 30 dias. É o fluxo com mais riscos: valor sem teto e corrida entre pedidos.", nodeIds: [...moduleIds("ref"), ...SHARED_IDS] },
    { id: "disputa", title: "Disputa (chargeback)", summary: "Abre uma disputa de até 120 dias. Mesmo desenho do reembolso, com outro prazo.", nodeIds: [...moduleIds("dsp"), ...SHARED_IDS] },
    { id: "conciliacao", title: "Conciliação", summary: "Abre uma conciliação de até 7 dias e lança a diferença no livro-razão.", nodeIds: [...moduleIds("stl"), ...SHARED_IDS] },
  ],
};
