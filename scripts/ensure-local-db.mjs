// Antes do dev, das migrações e dos testes de integração no Mac: se o banco local do Compose estiver desligado,
// abre o Docker (se precisar) e sobe só o serviço postgres. Fora do Mac, no CI ou com banco remoto, não faz nada.
import net from "node:net";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const root = fileURLToPath(new URL("..", import.meta.url));
config({ path: path.join(root, ".env") });
const COMPOSE_PORT = 5440;

if (process.platform !== "darwin" || process.env.CI) process.exit(0);
let url;
try {
  url = new URL(process.env.DATABASE_URL ?? "");
} catch {
  process.exit(0);
}
const host = url.hostname;
const port = Number(url.port || 5432);
if (!["localhost", "127.0.0.1", "::1"].includes(host)) process.exit(0);

const reachable = () =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 1500 });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("timeout", () => (socket.destroy(), resolve(false)));
    socket.once("error", () => resolve(false));
  });
if (await reachable()) process.exit(0);
if (port !== COMPOSE_PORT) {
  console.warn(`[banco] Nada responde em ${host}:${port}, e esse não é o banco do Compose (${COMPOSE_PORT}). Suba-o antes.`);
  process.exit(0);
}

const dockerUp = () => {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
if (!dockerUp()) {
  console.log("[banco] Abrindo o Docker…");
  execFileSync("open", ["-a", "Docker"]);
  const deadline = Date.now() + 120_000;
  while (!dockerUp()) {
    if (Date.now() > deadline) throw Error("[banco] O Docker não respondeu em 2 minutos.");
    await new Promise((r) => setTimeout(r, 2000));
  }
}
console.log("[banco] Subindo o banco local…");
execFileSync("docker", ["compose", "up", "-d", "--wait", "postgres"], { cwd: root, stdio: "inherit" });
