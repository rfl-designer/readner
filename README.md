# Readner

Revise pull requests por um **grafo de fluxo**, não por uma lista de arquivos.

1. Você escolhe os repositórios.
2. O Readner lista as PRs abertas deles.
3. Ao abrir uma PR, um agente da Anthropic lê o diff e monta o grafo: da entrada (rota, comando, tela) até o efeito (banco, fila, API externa).
4. Você clica em um nó, vê o diff, expande o contexto e comenta nas linhas.
5. Você envia tudo ao GitHub como uma review.

## Começar rápido (modo demo)

O modo demo usa PRs fictícias. Ele não precisa de chaves e não envia nada para fora.

```bash
npm install
npm run demo
```

Abra <http://localhost:5173>.

## Usar com seus repositórios

```bash
cp .env.example .env
```

Preencha o `.env`:

| Variável | Para que serve |
| --- | --- |
| `GITHUB_TOKEN` | Ler PRs e enviar reviews. |
| `ANTHROPIC_API_KEY` | Rodar o agente que gera o grafo. |
| `ANTHROPIC_MODEL` | Opcional. Padrão: `claude-opus-5-5`. |
| `ANTHROPIC_EFFORT` | Opcional. `low`, `medium`, `high`, `xhigh` ou `max`. Padrão: `high`. |

**Token do GitHub.** Use um token clássico com os escopos `repo` e `read:org`.
Em um token fine-grained, dê estas permissões: *Pull requests* (leitura e escrita), *Contents* (leitura) e *Metadata* (leitura).
Um token fine-grained vale para um só dono. Para usar repositórios de uma organização, escolha essa organização em *Resource owner* ao criar o token.

**Organizações com SSO.** Autorize o token em *GitHub → Settings → Tokens → Configure SSO*. Sem isso, o GitHub recusa a organização. O Readner mostra o aviso no seletor e continua com as outras.

Depois rode:

```bash
npm run dev      # desenvolvimento: API em :3001, interface em :5173
```

Ou, para uso diário:

```bash
npm run build
npm start        # tudo em http://localhost:3001
```

## Como usar

- **Repositórios.** Clique em *Repositórios* e marque os que quer acompanhar. A lista traz seus repositórios e os de todas as suas organizações. Use o filtro *dono* para ver uma organização. Para uma organização que não aparece, digite o nome dela no campo de baixo. A escolha fica salva em `data/`.
- **Grafo.** Ao abrir uma PR sem grafo, o agente começa sozinho. O progresso aparece na tela. O grafo fica salvo, então abrir a PR de novo não gasta API. Use *Regenerar grafo* para repetir.
- **Nó.** Clique para abrir o diff dos arquivos dele. Clique duas vezes (ou no ícone de expandir) para tela cheia. Arraste a borda do painel para mudar a largura. `Esc` fecha.
- **Notas do agente.** Cada nó pode ter pontos de atenção (risco alto, médio ou baixo). Clique no `arquivo:linha` para ir direto ao trecho.
- **Nota para a review.** Em *Comentar na linha*, o texto da nota abre em um campo editável. Ao confirmar, ele vira comentário pendente naquela linha. Em *Adicionar ao resumo*, a nota entra no resumo da review. Use o resumo quando a nota não aponta para uma linha do diff. Nada vai ao GitHub antes de você enviar a review.
- **Linha para frente, dependências ao lado.** O grafo tem uma linha principal que anda sempre para a frente: rota → middleware → FormRequest → controller → serviço → efeitos finais. A entrada é sempre o primeiro nó. Uma dependência injetada que continua o fluxo (o controller chama o serviço) fica na linha, depois de quem a chama. Uma dependência de apoio (por exemplo, uma classe de acesso) vira um *ramo lateral*, com traço *traço-ponto* e o texto "usa (construtor)" ou "usa (método)". A seta vai de quem injeta para a dependência. O ramo liga só ao arquivo que o injeta. Se o FormRequest injeta um Service, a ligação é FormRequest → Service. O Service não liga ao controller, a menos que o controller também o injete.
- **Organizar o fluxo.** Arraste os nós para onde quiser. O Readner guarda as posições por PR e por direção do grafo. As ligações contornam os nós e mostram o rótulo. Passe o mouse sobre um nó para destacar as ligações dele. O botão de reorganizar (último ícone no canto do grafo) volta ao layout automático.
- **PRs grandes em fatias.** Uma PR com 40 arquivos ou mais, ou com 3000 linhas ou mais, é dividida em *fatias verticais*. Cada fatia é um fluxo de ponta a ponta, com o seu próprio grafo. O agente faz isso em dois passos: primeiro ele propõe as fatias só pelos nomes dos arquivos. Depois ele monta o grafo de cada fatia, até 3 ao mesmo tempo. Um arquivo pode estar em mais de uma fatia. Nesse caso o nó aparece repetido em cada uma. Troque de fatia na barra acima do grafo. O Readner guarda as posições dos nós por fatia. Os botões *Dividir em fatias* e *Grafo único* mudam o tipo de grafo de qualquer PR. Se o agente falha em uma fatia, ela fica com um nó só, com os arquivos dela, e as outras seguem normalmente. Os limites mudam com `SLICE_FILES` e `SLICE_LINES` no `.env`.
- **Contexto.** Nós tracejados não mudaram na PR. O agente os incluiu porque fazem parte do caminho.
- **Expandir o diff.** Os botões entre os blocos mostram as linhas ocultas, 20 por vez, ou todas.
- **Comentar.** Passe o mouse sobre o número da linha e clique em **+**. O comentário fica *pendente* no seu navegador.
- **Enviar.** Clique em *Enviar review*. Escolha *Comentar*, *Aprovar* ou *Pedir alterações*. Todos os pendentes seguem juntos, em uma review só.
- **Responder.** Em um comentário que já existe no GitHub, clique em *Responder*. A resposta vai na hora.
- **Todos os arquivos.** Mostra o diff completo, sem passar pelo grafo.

## Como funciona

```
shared/   tipos e parser de diff (usados pelo servidor e pela interface)
server/   Express em 127.0.0.1
  github.ts         cliente da API do GitHub
  agent/            agente (API de mensagens, laço de ferramentas)
  graph.ts          schema e normalização do grafo
  demo/             PRs fictícias do modo demo
web/      React + Vite + React Flow (grafo) + dagre (layout)
```

**Agente.** O servidor envia ao Claude a lista de arquivos e os patches. O Claude pode chamar:
`read_file`, `list_directory`, `search_code` e `read_diff` para entender o contexto. Ao final ele chama `submit_graph`.
O servidor valida o grafo. Ele remove ligações inválidas e cria um nó "Outros arquivos" para qualquer arquivo do diff que o modelo esqueceu.
Os resultados das ferramentas são somente leitura.

**Segurança.**
- Os tokens ficam só no servidor. O navegador nunca os vê.
- O servidor escuta só em `127.0.0.1`. Pedidos que alteram dados com `Origin` de fora de `localhost` são recusados.
- O texto da PR (título, descrição, código) é tratado como dado não confiável no prompt do agente.

## Conectar um agente (MCP)

Um agente externo (por exemplo, o Claude Code) pode entrar no Readner, ler as PRs e **enviar o grafo**. Você vê o grafo na tela em poucos segundos.

```bash
npm run build && npm start     # use o app compilado: a página de aprovação vem dele
claude mcp add --transport http readner http://127.0.0.1:3001/mcp
```

Use `127.0.0.1` na URL. Não use `localhost`.

**Como o login funciona.**
1. O agente abre o navegador na página de aprovação do Readner.
2. O terminal onde o Readner roda mostra um **código de 8 letras** (ex.: `K7QM-X2TP`).
3. Você digita o código na página, confere as permissões e clica em **Aprovar**.
4. O agente recebe um token de acesso curto. Você vê e revoga as conexões em **Agentes** (barra de cima).

**Autenticador (Google Authenticator, Authy, 1Password…).** Em vez do código do terminal, você pode aprovar com o código de 6 dígitos de um app autenticador (TOTP, RFC 6238).

```bash
npm run mfa -- setup    # mostra um QR code no terminal e pede um código para confirmar
npm run mfa -- status   # diz se está ativo
npm run mfa -- reset    # volta ao código do terminal
```

Com o autenticador ativo, o terminal não mostra mais código nenhum. Cada código vale uma vez só, e 10 erros seguidos bloqueiam as aprovações por 15 minutos. O cadastro só roda no terminal: nenhuma rota web cria ou troca o segredo. O segredo fica em `data/auth/totp.json` (modo 0600). Quem lê esse arquivo gera os códigos, então proteja a pasta `data`.

**Permissões (escopos).** `pulls:read` lê PRs, diffs e arquivos. `graph:write` envia grafos. O agente nunca comenta nem posta review no GitHub.

**Ferramentas.** `list_pulls`, `get_pull`, `read_diff`, `read_file`, `list_directory`, `search_code`, `get_graph_instructions`, `get_graph`, `submit_graph`, `submit_sliced_graph`. Há também o prompt `analisar_pr`.

**Segurança.**

| Risco | Defesa |
| --- | --- |
| Alguém liga o agente sem você saber | Aprovação humana: código que só aparece no terminal, ou código do app autenticador (TOTP, uso único). 5 erros cancelam o pedido (válido por 10 min). |
| Roubo do código de autorização | OAuth 2.1 com PKCE (S256 obrigatório), código de uso único válido por 60 s. Se alguém reusa o código, a conexão é revogada. |
| Token vazado | Access token dura 15 min. Refresh token gira a cada uso. Se um refresh antigo reaparece, a conexão inteira é revogada. Limite absoluto de 90 dias. |
| Token usado em outro servidor | Cada token vale só para `<URL>/mcp` (RFC 8707). |
| Leitura do disco | Só guardamos o hash SHA-256 dos tokens. O arquivo tem modo 0600. |
| Agente lê repositório que você não escolheu | Ele só vê os repositórios selecionados no Readner. |
| Redirecionamento malicioso | Só `http://127.0.0.1` ou URLs exatas em `READNER_MCP_REDIRECTS`. |
| DNS rebinding e clickjacking | O servidor recusa `Host` desconhecido (421) e envia `X-Frame-Options: DENY`. |
| Força bruta e abuso | Limite de pedidos por IP no registro, na aprovação e no `/mcp`. |
| Texto da PR com ordens ao agente | Todo conteúdo de PR sai marcado como dado não confiável. |
| Rastro | Registro de auditoria (`data/auth/audit.log`) sem tokens, códigos nem conteúdo de PR. |

**Limites desta versão.** O uso é **só local**. A interface e a API do Readner não têm login próprio: quem alcança a porta controla o app. Para acesso remoto, ponha um proxy HTTPS na frente e defina `READNER_PUBLIC_URL`, `READNER_ALLOWED_HOSTS` e `READNER_MCP_REDIRECTS` (veja `.env.example`). Faça isso só depois de proteger a interface também.

## Testes

```bash
npm test           # parser de diff, grafo, linhas ocultas, agente (com API falsa)
npm run typecheck
```

## Limites conhecidos

- O GitHub só aceita comentário em linhas que aparecem no diff. Nas linhas de contexto que você expande, o botão **+** não aparece.
- Arquivos binários ou muito grandes não trazem patch na API do GitHub. Eles aparecem sem diff.
- `search_code` usa o índice do GitHub, que olha só o branch padrão e pode estar atrasado.
- Comentários de várias linhas não são suportados ainda.
