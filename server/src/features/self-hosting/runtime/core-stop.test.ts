import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");

/** A server entry whose one request waits until the test lets it finish. */
const SERVER_ENTRY = `
import { createServer } from "node:http";
export const loadSelfHostedServerConfig = (env) => ({ port: Number(env.PORT) });
export const hasRunningBackup = () => false;
export const startSelfHostedServer = ({ port }) =>
  createServer((request, response) => {
    process.stdout.write("request started\\n");
    process.stdin.once("data", () => response.end("saved"));
  }).listen(port, "127.0.0.1");
`;

async function getFreePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

/** Sends no request: core would accept it before it handles the signal. */
function isPortOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

// systemd signals the whole service, and the launcher then signals its child.
it("finishes the open request when core gets the stop signal two times", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "memex-core-stop-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const entry = path.join(folder, "server.mjs");
  await writeFile(entry, SERVER_ENTRY);
  const port = await getFreePort();
  const core = spawn(
    process.execPath,
    [path.join(REPO_ROOT, "server/launcher/core.mjs")],
    {
      env: {
        PATH: process.env.PATH,
        MEMEX_CORE_ENABLE_AUTH: "false",
        MEMEX_CORE_ENABLE_STORAGE: "false",
        MEMEX_CORE_ENABLE_FUNCTIONS: "false",
        MEMEX_CORE_ENABLE_SERVER: "true",
        MEMEX_CORE_SERVER_ENTRY: entry,
        MEMEX_CORE_SERVER_PORT: String(port),
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  onTestFinished(() => void core.kill("SIGKILL"));
  const exited = once(core, "exit");
  let output = "";
  const waitForOutput = async (text: string) => {
    while (!output.includes(text)) {
      const [chunk] = await once(core.stdout, "data");
      output += String(chunk);
    }
  };
  await waitForOutput("[core] ready");
  const answer = fetch(`http://127.0.0.1:${port}/`).then((response) =>
    response.text(),
  );
  await waitForOutput("request started");

  core.kill("SIGTERM");
  await expect.poll(() => isPortOpen(port), { timeout: 10_000 }).toBe(false);
  core.kill("SIGTERM");
  core.stdin.write("finish\n");

  expect(await answer).toBe("saved");
  expect(await exited).toEqual([0, null]);
});
