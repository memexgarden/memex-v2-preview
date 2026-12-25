import { spawn } from "node:child_process";
import { once } from "node:events";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { watchProcess } from "../../../../../testing/e2e/pglite/watched-process";

async function startServer(onRequest: string) {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `require("node:http").createServer((request, response) => { ${onRequest} })
        .listen(0, "127.0.0.1", function () { console.log(this.address().port) })`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const server = watchProcess(child);
  const [port] = await once(child.stdout, "data");
  return {
    ...server,
    child,
    address: `http://127.0.0.1:${String(port).trim()}`,
  };
}

it("fails a request with the exit code and the last output of the server", async () => {
  const server = await startServer('throw new Error("The pool is broken")');

  const early = /ended before its stop with exit code 1[^]*The pool is broken/;
  await expect(server.fetch(server.address)).rejects.toThrow(early);
  await expect(server.fetch(server.address)).rejects.toThrow(early);
  await expect(server.stop()).rejects.toThrow(early);
});

it("fails a request with the signal that ended the server", async () => {
  const server = await startServer('process.kill(process.pid, "SIGKILL")');

  await expect(server.fetch(server.address)).rejects.toThrow(
    "ended before its stop with signal SIGKILL",
  );
});

it("fails the stop of a server that ended without a request", async () => {
  const server = await startServer("");
  server.child.kill("SIGKILL");
  await once(server.child, "exit");

  await expect(server.stop()).rejects.toThrow(
    "ended before its stop with signal SIGKILL",
  );
});

it("names the cause of a failed request to a server that runs", async () => {
  const server = await startServer("request.socket.destroy()");
  const cause = "fetch failed (UND_ERR_SOCKET: other side closed)";

  await expect(server.fetch(server.address)).rejects.toThrow(cause);

  const { auth } = createClient(server.address, "key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: server.fetch },
  });
  const { error } = await withExpectedConsoleCalls({
    expectations: [{ id: "auth-js", method: "error", messageIncludes: cause }],
    run: () => auth.signUp({ email: "a@example.com", password: "a" }),
  });
  expect(error?.message).toBe(cause);
  await server.stop();
});
