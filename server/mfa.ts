import path from "node:path";
import readline from "node:readline/promises";
import QRCode from "qrcode";
import { dataRoot } from "./store.js";
import { matchStep, newSecret, otpauthUri, TotpStore } from "./mcp/totp.js";

// Uso: npm run mfa -- setup | status | reset
// O cadastro só acontece aqui, no terminal da máquina que roda o Readner. Nenhuma rota web cria ou troca o segredo.

const store = new TotpStore(path.join(dataRoot(), "auth", "totp.json"));
const cmd = process.argv[2] ?? "status";

async function ask(q: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(q)).trim();
  } finally {
    rl.close();
  }
}

if (cmd === "status") {
  console.log((await store.enrolled()) ? "Autenticador: ATIVO. Aprovar um agente exige o código do app." : "Autenticador: inativo. Aprovar um agente exige o código que aparece neste terminal.");
} else if (cmd === "reset") {
  console.log((await store.reset()) ? "Autenticador removido. Voltamos ao código do terminal." : "Não havia autenticador ativo.");
} else if (cmd === "setup") {
  if (await store.enrolled()) {
    console.error("O autenticador já está ativo. Para trocar, rode `npm run mfa -- reset` e depois `npm run mfa -- setup`.");
    process.exit(1);
  }
  const secret = newSecret();
  const uri = otpauthUri(secret, "agentes");
  console.log("\nEscaneie o QR code com o Google Authenticator, Authy, 1Password ou similar:\n");
  console.log(await QRCode.toString(uri, { type: "terminal", small: true }));
  console.log("Se não puder escanear, cadastre à mão (tipo: baseado em tempo):");
  console.log(`  Segredo: ${secret.match(/.{1,4}/g)!.join(" ")}\n`);
  // Só grava depois de provar que o app foi configurado direito.
  let step: number | null = null;
  for (let i = 0; i < 3 && step === null; i++) {
    step = matchStep(secret, await ask("Digite o código de 6 dígitos que o app mostra agora: "), Date.now());
    if (step === null) console.log("Código errado. Confira o app e tente de novo.");
  }
  if (step === null) {
    console.error("Não consegui confirmar o código. Nada foi ativado.");
    process.exit(1);
  }
  // Esse código já foi visto na tela. Ele não vale mais para aprovar nada.
  await store.enroll(secret, step);
  console.log("\nAutenticador ativado. Daqui em diante, aprovar um agente exige o código do app.");
} else {
  console.error("Use: npm run mfa -- setup | status | reset");
  process.exit(1);
}
