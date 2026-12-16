import { structuredPatch } from "diff";
import type {
  FileStatus, PrGraph, PullDetail, PullFile, PullSummary, RepoListing, RepoRef, ReviewComment, SubmitReviewRequest,
} from "../../shared/types.js";
import { HttpError, type CodeHit, type DirEntry, type PullProvider } from "../provider.js";
import { LOJA_CONTEXT, LOJA_FILES, type FixtureFile } from "./files-loja.js";
import { AUTH_FILES, PAINEL_FILES } from "./files-small.js";
import { PAGAMENTOS_FILES } from "./files-pagamentos.js";
import { PAGAMENTOS_SLICES, pagamentosGraph, type DemoSlicePlan } from "./graph-pagamentos.js";
import { assembleSlicedGraph, type PlannedSlice } from "../slices.js";
import { normalizeGraph } from "../graph.js";
import { RawGraphSchema } from "../graph.js";
import type { z } from "zod";

type RawGraph = z.input<typeof RawGraphSchema>;

interface DemoPull {
  repo: string;
  number: number;
  title: string;
  body: string;
  author: string;
  draft: boolean;
  headRef: string;
  baseRef: string;
  files: FixtureFile[];
  context?: Record<string, string>;
  comments: ReviewComment[];
  daysAgo: number;
  labels: { name: string; color: string }[];
  graph: (lineOf: (path: string, re: RegExp) => number) => RawGraph;
  /** Divisão em fatias verticais (para a demonstração das fatias). */
  slicePlan?: DemoSlicePlan;
}

function toPatch(f: FixtureFile): string {
  const p = structuredPatch(f.path, f.path, f.before ?? "", f.after, "", "", { context: 3 });
  return p.hunks
    .map((h) => `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join("\n")}`)
    .join("\n");
}

function toPullFile(f: FixtureFile): PullFile {
  const patch = toPatch(f);
  const lines = patch.split("\n");
  const status: FileStatus = f.before === null ? "added" : "modified";
  return {
    path: f.path,
    status,
    additions: lines.filter((l) => l.startsWith("+")).length,
    deletions: lines.filter((l) => l.startsWith("-")).length,
    patch,
  };
}

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
// SHAs falsos, mas hexadecimais. Base começa com "b", head com "a".
const sha = (kind: "a" | "b", n: number) => (kind + n.toString(16).padStart(6, "0") + "0123456789abcdef0123456789abcdef01234567").slice(0, 40);

const PULLS: DemoPull[] = [
  {
    repo: "acme/loja-api",
    number: 52,
    title: "Cancelamento de pedidos pelo cliente",
    body: "Adiciona `POST /api/orders/{order}/cancel`.\n\n- Só o dono do pedido cancela (middleware)\n- Pedidos `pending` e `paid` podem ser cancelados\n- Dispara `OrderCancelled`: estorno, reposição de estoque e e-mail\n- Migração com `cancelled_at` e `cancellation_reason`",
    author: "mariana-dev",
    draft: false,
    headRef: "feat/cancelar-pedido",
    baseRef: "main",
    files: LOJA_FILES,
    context: LOJA_CONTEXT,
    comments: [],
    daysAgo: 1,
    labels: [{ name: "feature", color: "0e8a16" }, { name: "backend", color: "1d76db" }],
    graph: (L) => ({
      title: "Cancelamento de pedidos pelo cliente",
      overview:
        "A PR cria a rota `POST /orders/{order}/cancel`. O middleware confere o dono do pedido, o controller delega ao `OrderCancellationService`, que muda o status em transação e dispara `OrderCancelled`. Três listeners reagem: estorno, reposição de estoque e e-mail (via job com atraso). Há migração e testes de feature.",
      nodes: [
        { id: "route", kind: "entrypoint", label: "POST /orders/{order}/cancel", summary: "Nova rota protegida por `auth:sanctum` e pelo middleware `EnsureOrderOwner`.", changed: true, files: [{ path: "routes/api.php" }], notes: [] },
        { id: "mw", kind: "middleware", label: "EnsureOrderOwner", symbol: "EnsureOrderOwner::handle", summary: "Responde 403 quando o pedido não é do usuário autenticado.", changed: true, files: [{ path: "app/Http/Middleware/EnsureOrderOwner.php" }], notes: [{ severity: "low", text: "Administradores e suporte não conseguem cancelar pelo cliente. Confirme se isso é intencional.", path: "app/Http/Middleware/EnsureOrderOwner.php", line: L("app/Http/Middleware/EnsureOrderOwner.php", /user_id !==/) }] },
        { id: "req", kind: "request", label: "CancelOrderRequest", summary: "Valida `reason` (5 a 500 caracteres) e `refund_to_wallet` opcional.", changed: true, files: [{ path: "app/Http/Requests/CancelOrderRequest.php" }], notes: [] },
        { id: "ctrl", kind: "controller", label: "OrderController@cancel", symbol: "OrderController::cancel", summary: "Recebe o `CancelOrderRequest` no método e o `OrderCancellationService` no construtor. Delega o cancelamento ao serviço e devolve o pedido atualizado.", changed: true, files: [{ path: "app/Http/Controllers/OrderController.php" }], notes: [] },
        { id: "svc", kind: "service", label: "OrderCancellationService", symbol: "OrderCancellationService::cancel", summary: "Valida se o pedido pode ser cancelado, grava o novo status em transação e dispara o evento.", changed: true, files: [{ path: "app/Services/OrderCancellationService.php" }], notes: [{ severity: "high", text: "O evento é disparado dentro da transação. Os listeners rodam antes do commit e o estorno pode acontecer mesmo se a transação falhar depois. Use `ShouldDispatchAfterCommit` no evento ou dispare após `DB::transaction`.", path: "app/Services/OrderCancellationService.php", line: L("app/Services/OrderCancellationService.php", /OrderCancelled::dispatch/) }, { severity: "medium", text: "Duas requisições simultâneas passam por `isCancellable()` antes do `save()`. Falta `lockForUpdate()` para evitar cancelamento duplo e estorno em dobro.", path: "app/Services/OrderCancellationService.php", line: L("app/Services/OrderCancellationService.php", /isCancellable/) }] },
        { id: "model", kind: "model", label: "Order", symbol: "Order::isCancellable", summary: "Novo status `cancelled`, cast de `cancelled_at` e regra `isCancellable()`.", changed: true, files: [{ path: "app/Models/Order.php" }], notes: [] },
        { id: "mig", kind: "database", label: "orders + cancelled_at", summary: "Adiciona `cancelled_at`, `cancellation_reason` e índice composto com `status`.", changed: true, files: [{ path: "database/migrations/2026_12_10_120000_add_cancellation_to_orders_table.php" }], notes: [{ severity: "low", text: "Em tabelas grandes, `ALTER TABLE` com índice pode bloquear escrita. Verifique o tamanho de `orders` em produção.", path: "database/migrations/2026_12_10_120000_add_cancellation_to_orders_table.php", line: L("database/migrations/2026_12_10_120000_add_cancellation_to_orders_table.php", /->index\(/) }] },
        { id: "evt", kind: "event", label: "OrderCancelled", summary: "Evento com o pedido e a flag de estorno para carteira. Registrado no `EventServiceProvider` com três listeners.", changed: true, files: [{ path: "app/Events/OrderCancelled.php" }, { path: "app/Providers/EventServiceProvider.php" }], notes: [] },
        { id: "refund", kind: "event", label: "RefundPayment", symbol: "RefundPayment::handle", summary: "Estorna no gateway ou credita na carteira, conforme `refund_to_wallet`.", changed: true, files: [{ path: "app/Listeners/RefundPayment.php" }], notes: [{ severity: "high", text: "Roda de forma síncrona. Se o gateway falhar, a exceção sobe até a requisição e o cliente vê erro, com o pedido já marcado como cancelado. Mova para fila com retry (`ShouldQueue`) e registre o estorno pendente.", path: "app/Listeners/RefundPayment.php", line: L("app/Listeners/RefundPayment.php", /gateway->refund/) }, { severity: "medium", text: "O listener não é idempotente. Um retry credita a carteira duas vezes.", path: "app/Listeners/RefundPayment.php", line: L("app/Listeners/RefundPayment.php", /wallet->credit/) }] },
        { id: "gw", kind: "external", label: "PaymentGateway", symbol: "PaymentGateway::refund", summary: "Cliente HTTP do gateway. Sem mudanças, mas é o ponto onde o estorno pode falhar.", changed: false, files: [{ path: "app/Services/PaymentGateway.php" }], notes: [] },
        { id: "stock", kind: "event", label: "RestockItems", symbol: "RestockItems::handle", summary: "Devolve a quantidade de cada item ao estoque do produto.", changed: true, files: [{ path: "app/Listeners/RestockItems.php" }], notes: [{ severity: "medium", text: "Leitura, soma e gravação sem lock: duas vendas ou cancelamentos ao mesmo tempo perdem unidades. Use `increment('stock', $qty)`. Há também N+1 em `Product::find` dentro do laço.", path: "app/Listeners/RestockItems.php", line: L("app/Listeners/RestockItems.php", /stock \+ /) }] },
        { id: "mailL", kind: "event", label: "ScheduleCancellationEmail", summary: "Agenda o job de e-mail com 1 minuto de atraso.", changed: true, files: [{ path: "app/Listeners/ScheduleCancellationEmail.php" }], notes: [] },
        { id: "job", kind: "job", label: "SendCancellationEmail", symbol: "SendCancellationEmail::handle", summary: "Job em fila, com 3 tentativas. Envia `OrderCancelledMail` ao cliente.", changed: true, files: [{ path: "app/Jobs/SendCancellationEmail.php" }], notes: [] },
        { id: "test", kind: "test", label: "CancelOrderTest", summary: "Cobre o cancelamento pelo dono e o 403 para outro usuário.", changed: true, files: [{ path: "tests/Feature/CancelOrderTest.php" }], notes: [{ severity: "medium", text: "Faltam testes para pedido `shipped` (deve falhar), `reason` inválido e falha do gateway.", path: "tests/Feature/CancelOrderTest.php", line: L("tests/Feature/CancelOrderTest.php", /test_other_user/) }] },
      ],
      edges: [
        { source: "route", target: "mw", label: "passa por", kind: "calls" },
        { source: "mw", target: "ctrl", label: "chama", kind: "calls" },
        { source: "req", target: "ctrl", label: "injeta no método", kind: "injects" },
        { source: "svc", target: "ctrl", label: "injeta no construtor", kind: "injects" },
        { source: "svc", target: "model", label: "isCancellable()", kind: "reads" },
        { source: "svc", target: "mig", label: "grava cancelled_at", kind: "writes" },
        { source: "svc", target: "evt", label: "dispara", kind: "dispatches" },
        { source: "evt", target: "refund", kind: "dispatches" },
        { source: "evt", target: "stock", kind: "dispatches" },
        { source: "evt", target: "mailL", kind: "dispatches" },
        { source: "refund", target: "gw", label: "refund()", kind: "calls" },
        { source: "mailL", target: "job", label: "dispatch + delay", kind: "dispatches" },
        { source: "route", target: "test", label: "coberto por", kind: "depends" },
      ],
    }),
    slicePlan: {
      overview: "A PR tem um pedido HTTP e três efeitos que reagem ao evento `OrderCancelled`. Cada fatia segue um desses caminhos. O serviço, o evento e o modelo aparecem em mais de uma fatia.",
      slices: [
        { id: "pedido", title: "Pedir o cancelamento", summary: "Da rota até a mudança de status: middleware, validação, controller, serviço, modelo, migração e teste.", nodeIds: ["route", "mw", "req", "ctrl", "svc", "model", "mig", "test"] },
        { id: "estorno", title: "Estorno do pagamento", summary: "O evento chama o listener que estorna no gateway ou credita na carteira. É o ponto com mais risco.", nodeIds: ["svc", "evt", "refund", "gw"] },
        { id: "estoque", title: "Reposição de estoque", summary: "O listener devolve a quantidade de cada item ao estoque do produto.", nodeIds: ["svc", "evt", "stock", "model"] },
        { id: "email", title: "E-mail ao cliente", summary: "O listener agenda um job em fila que envia o e-mail de cancelamento.", nodeIds: ["svc", "evt", "mailL", "job"] },
      ],
    },
  },
  {
    repo: "acme/loja-api",
    number: 49,
    title: "Limita tentativas de login por e-mail e IP",
    body: "Hoje o throttle da rota só olha o IP. Agora bloqueamos 5 tentativas erradas por minuto para o par e-mail + IP.",
    author: "joaosilva",
    draft: true,
    headRef: "fix/login-throttle",
    baseRef: "main",
    files: AUTH_FILES,
    comments: [],
    daysAgo: 3,
    labels: [{ name: "segurança", color: "d93f0b" }],
    graph: (L) => ({
      title: "Limita tentativas de login por e-mail e IP",
      overview: "O `AuthController@login` passa a usar o `RateLimiter` com chave por e-mail e IP. Acertos limpam o contador, erros incrementam. Um teste de feature cobre o bloqueio na sexta tentativa.",
      nodes: [
        { id: "login", kind: "entrypoint", label: "POST /login", summary: "Rota existente, com `throttle:10,1` por IP. Sem mudanças.", changed: false, files: [], notes: [] },
        { id: "ctrl", kind: "controller", label: "AuthController@login", symbol: "AuthController::login", summary: "Calcula a chave `login:{email}|{ip}`, bloqueia após 5 erros e limpa o contador ao acertar.", changed: true, files: [{ path: "app/Http/Controllers/AuthController.php" }], notes: [{ severity: "medium", text: "O contador sobe também para e-mails que não existem, o que evita revelar quais contas existem. Mas a chave inclui o IP: um ataque distribuído (vários IPs, um e-mail) não é bloqueado. Considere um limite extra só por e-mail, com janela maior.", path: "app/Http/Controllers/AuthController.php", line: L("app/Http/Controllers/AuthController.php", /RateLimiter::hit/) }] },
        { id: "rl", kind: "external", label: "RateLimiter", summary: "Facade do Laravel (cache). Guarda tentativas por 60 segundos.", changed: false, files: [], notes: [] },
        { id: "test", kind: "test", label: "LoginThrottleTest", summary: "Cinco falhas retornam 422 e a sexta dispara o bloqueio.", changed: true, files: [{ path: "tests/Feature/LoginThrottleTest.php" }], notes: [] },
      ],
      edges: [
        { source: "login", target: "ctrl", kind: "calls" },
        { source: "ctrl", target: "rl", label: "hit / clear", kind: "writes" },
        { source: "ctrl", target: "test", label: "coberto por", kind: "depends" },
      ],
    }),
  },
  {
    repo: "acme/painel-web",
    number: 18,
    title: "Filtro por status na lista de pedidos",
    body: "Adiciona abas de status em `/pedidos`. O filtro vai na query (`?status=`) e reinicia a paginação.",
    author: "carla-ui",
    draft: false,
    headRef: "feat/filtro-status",
    baseRef: "main",
    files: PAINEL_FILES,
    comments: [],
    daysAgo: 0,
    labels: [{ name: "frontend", color: "5319e7" }],
    graph: (L) => ({
      title: "Filtro por status na lista de pedidos",
      overview: "A página de pedidos ganha o componente `StatusFilter`. O estado `status` alimenta o hook `useOrders`, que inclui o status na query key e na chamada à API. Mudar o filtro volta para a página 1.",
      nodes: [
        { id: "page", kind: "ui", label: "OrdersPage", symbol: "OrdersPage", summary: "Guarda `status`, zera a página ao trocar o filtro e repassa ao hook.", changed: true, files: [{ path: "src/pages/OrdersPage.tsx" }], notes: [] },
        { id: "filter", kind: "ui", label: "StatusFilter", symbol: "StatusFilter", summary: "Abas com `role=tab` para Todos, Pendentes, Pagos, Enviados e Cancelados.", changed: true, files: [{ path: "src/components/StatusFilter.tsx" }, { path: "src/components/StatusFilter.test.tsx" }], notes: [{ severity: "low", text: "O container usa `role=tablist`, mas faltam `aria-controls` e navegação por setas. Para um filtro simples, `aria-pressed` em botões seria mais adequado.", path: "src/components/StatusFilter.tsx", line: L("src/components/StatusFilter.tsx", /role="tablist"/) }] },
        { id: "hook", kind: "service", label: "useOrders", symbol: "useOrders", summary: "Inclui `status` na query key e nos params. Usa `placeholderData` para evitar piscar a tabela.", changed: true, files: [{ path: "src/hooks/useOrders.ts" }], notes: [] },
        { id: "api", kind: "external", label: "GET /orders?status=", summary: "Endpoint do backend. O parâmetro `status` já existia? Confirme em `loja-api`.", changed: false, files: [], notes: [{ severity: "medium", text: "Nenhum arquivo da PR mostra que a API aceita `status`. Se não aceitar, o filtro não faz nada.", }] },
      ],
      edges: [
        { source: "page", target: "filter", label: "renderiza", kind: "renders" },
        { source: "filter", target: "page", label: "onChange", kind: "calls" },
        { source: "page", target: "hook", label: "useOrders(page, status)", kind: "calls" },
        { source: "hook", target: "api", label: "GET", kind: "reads" },
      ],
    }),
  },
  {
    repo: "globex/pagamentos",
    number: 31,
    title: "Reembolsos, disputas e conciliação",
    body: "Três fluxos de pós-venda no serviço de pagamentos:\n\n- **Reembolso** (30 dias)\n- **Disputa / chargeback** (120 dias)\n- **Conciliação** (7 dias)\n\nTodos usam o novo `Ledger` e disparam um webhook assinado... em breve.",
    author: "lucas-pay",
    draft: false,
    headRef: "feat/pos-venda",
    baseRef: "main",
    files: PAGAMENTOS_FILES,
    comments: [],
    daysAgo: 0,
    labels: [{ name: "feature", color: "0e8a16" }, { name: "grande", color: "b60205" }],
    graph: (L) => pagamentosGraph(L),
    slicePlan: PAGAMENTOS_SLICES,
  },
];

const REPOS: RepoRef[] = [
  { fullName: "acme/loja-api", private: true, description: "API da loja (Laravel)", pushedAt: ago(0), defaultBranch: "main" },
  { fullName: "acme/painel-web", private: true, description: "Painel administrativo (React)", pushedAt: ago(1), defaultBranch: "main" },
  { fullName: "acme/docs", private: false, description: "Documentação pública", pushedAt: ago(9), defaultBranch: "main" },
  { fullName: "acme/infra", private: true, description: "Terraform e pipelines", pushedAt: ago(20), defaultBranch: "main" },
  { fullName: "globex/pagamentos", private: true, description: "Serviço de pagamentos", pushedAt: ago(2), defaultBranch: "main" },
  { fullName: "globex/app-mobile", private: true, description: "App iOS e Android", pushedAt: ago(5), defaultBranch: "main" },
  { fullName: "voce/dotfiles", private: false, description: "Configurações pessoais", pushedAt: ago(40), defaultBranch: "main" },
];

const initialComments = (): Map<string, ReviewComment[]> => {
  const m = new Map<string, ReviewComment[]>();
  m.set("acme/loja-api#52", [
    {
      id: 9001, path: "app/Listeners/RestockItems.php", line: 14, side: "RIGHT",
      body: "Vamos precisar de `lockForUpdate()` aqui? Tivemos um bug parecido no checkout.",
      author: "pedro-ops", authorAvatar: "", createdAt: ago(0.5), inReplyToId: null, url: "#", outdated: false,
    },
  ]);
  return m;
};

export class DemoProvider implements PullProvider {
  private comments = initialComments();
  private nextId = 9100;

  private find(repo: string, number: number): DemoPull {
    const p = PULLS.find((x) => x.repo === repo && x.number === number);
    if (!p) throw new HttpError(404, "PR não encontrada (demo).");
    return p;
  }

  async viewer() {
    return { login: "voce", avatar: "" };
  }

  async listRepos(): Promise<RepoListing> {
    return {
      repos: REPOS,
      orgs: ["acme", "globex"],
      warnings: ["initech: Resource protected by organization SAML enforcement. Se a organização usa SSO, autorize o token em GitHub → Settings → Tokens → Configure SSO."],
    };
  }

  async listOrgRepos(org: string): Promise<RepoRef[]> {
    return REPOS.filter((r) => r.fullName.startsWith(org + "/"));
  }

  async listOpenPulls(repo: string): Promise<PullSummary[]> {
    return PULLS.filter((p) => p.repo === repo).map((p) => {
      const files = p.files.map(toPullFile);
      return {
        repo: p.repo, number: p.number, title: p.title, author: p.author, authorAvatar: "", draft: p.draft,
        headRef: p.headRef, baseRef: p.baseRef, createdAt: ago(p.daysAgo + 1), updatedAt: ago(p.daysAgo),
        url: `https://github.com/${p.repo}/pull/${p.number}`, labels: p.labels,
        additions: files.reduce((s, f) => s + f.additions, 0),
        deletions: files.reduce((s, f) => s + f.deletions, 0),
        changedFiles: files.length,
        comments: (this.comments.get(`${p.repo}#${p.number}`) ?? []).length,
        hasGraph: false,
      };
    });
  }

  async getPull(repo: string, number: number): Promise<PullDetail> {
    const p = this.find(repo, number);
    const files = p.files.map(toPullFile);
    return {
      repo, number, title: p.title, body: p.body, author: p.author, authorAvatar: "", draft: p.draft, state: "open",
      headRef: p.headRef, baseRef: p.baseRef, headSha: sha("a", number), baseSha: sha("b", number),
      url: `https://github.com/${repo}/pull/${number}`,
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      changedFiles: files.length, files,
      comments: this.comments.get(`${repo}#${number}`) ?? [],
      viewer: "voce",
    };
  }

  async getFile(repo: string, path: string, ref: string): Promise<string | null> {
    const isBase = ref.startsWith("b") || ref === "main";
    for (const p of PULLS.filter((x) => x.repo === repo)) {
      const f = p.files.find((x) => x.path === path);
      if (f) return isBase ? f.before : f.after;
      if (p.context?.[path]) return p.context[path];
    }
    return null;
  }

  async listDir(repo: string, path: string): Promise<DirEntry[] | null> {
    const prefix = path ? path.replace(/\/$/, "") + "/" : "";
    const names = new Map<string, DirEntry>();
    for (const p of PULLS.filter((x) => x.repo === repo)) {
      const all = [...p.files.map((f) => f.path), ...Object.keys(p.context ?? {})];
      for (const full of all) {
        if (!full.startsWith(prefix)) continue;
        const rest = full.slice(prefix.length);
        const [head, ...tail] = rest.split("/");
        names.set(head, { name: head, path: prefix + head, type: tail.length ? "dir" : "file" });
      }
    }
    return names.size ? [...names.values()] : null;
  }

  async searchCode(repo: string, query: string): Promise<CodeHit[]> {
    const hits: CodeHit[] = [];
    const q = query.toLowerCase();
    for (const p of PULLS.filter((x) => x.repo === repo)) {
      for (const f of p.files) {
        const base = f.before ?? "";
        const line = base.split("\n").find((l) => l.toLowerCase().includes(q));
        if (line) hits.push({ path: f.path, fragment: line.trim() });
      }
    }
    return hits;
  }

  async submitReview(repo: string, number: number, req: SubmitReviewRequest) {
    this.find(repo, number);
    const key = `${repo}#${number}`;
    const list = this.comments.get(key) ?? [];
    for (const c of req.comments) {
      list.push({
        id: this.nextId++, path: c.path, line: c.line, side: c.side, body: c.body, author: "voce", authorAvatar: "",
        createdAt: new Date().toISOString(), inReplyToId: null, url: "#", outdated: false,
      });
    }
    this.comments.set(key, list);
    return { url: `https://github.com/${repo}/pull/${number}` };
  }

  async reply(repo: string, number: number, commentId: number, body: string): Promise<ReviewComment> {
    const key = `${repo}#${number}`;
    const list = this.comments.get(key) ?? [];
    const parent = list.find((c) => c.id === commentId);
    if (!parent) throw new HttpError(404, "Comentário não encontrado.");
    const c: ReviewComment = { ...parent, id: this.nextId++, body, author: "voce", createdAt: new Date().toISOString(), inReplyToId: parent.id };
    list.push(c);
    this.comments.set(key, list);
    return c;
  }

  /** Grafo pronto da PR de demonstração (com números de linha reais). */
  demoGraph(repo: string, number: number): RawGraph {
    const p = this.find(repo, number);
    const lineOf = (path: string, re: RegExp) => {
      const f = p.files.find((x) => x.path === path);
      const idx = f ? f.after.split("\n").findIndex((l) => re.test(l)) : -1;
      return idx >= 0 ? idx + 1 : 1;
    };
    return p.graph(lineOf);
  }

  /** PR com divisão pronta em fatias? */
  hasDemoSlices(repo: string, number: number): boolean {
    return !!this.find(repo, number).slicePlan;
  }

  /** Grafo em fatias da PR de demonstração: cada fatia pega um subconjunto dos nós (que podem se repetir). */
  demoSlices(repo: string, number: number, files: PullFile[]): PrGraph | null {
    const p = this.find(repo, number);
    if (!p.slicePlan) return null;
    const full = this.demoGraph(repo, number);
    const diff = new Map(files.map((f) => [f.path, f]));
    const planned: PlannedSlice[] = [];
    const results = p.slicePlan.slices.map((s) => {
      const ids = new Set(s.nodeIds);
      const nodes = full.nodes.filter((n) => ids.has(n.id));
      const paths = [...new Set(nodes.flatMap((n) => (n.files ?? []).map((f) => f.path)))].filter((x) => diff.has(x));
      planned.push({ id: s.id, title: s.title, summary: s.summary, files: paths });
      const raw = RawGraphSchema.parse({ ...full, nodes, edges: (full.edges ?? []).filter((e) => ids.has(e.source) && ids.has(e.target)) });
      return { graph: normalizeGraph(raw, paths.map((x) => diff.get(x)!)) };
    });
    return assembleSlicedGraph({ title: full.title ?? "", overview: p.slicePlan.overview, slices: planned }, results);
  }
}
