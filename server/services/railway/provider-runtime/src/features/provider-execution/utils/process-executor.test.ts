import { afterEach, describe, expect, it, vi } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { NodeProcessExecutor } from "./process-executor";

const executor = () => new NodeProcessExecutor(process.env);
const node = (script: string) => ({
  command: process.execPath,
  args: ["-e", script],
  cwd: process.cwd(),
  env: {},
});
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NodeProcessExecutor", () => {
  it("does not signal the process group of an ended process", async () => {
    const handle = await executor().start(node(""));
    await handle.wait();
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    handle.cancel();
    expect(kill).not.toHaveBeenCalled();
  });

  it("sends the first messages and gives all output before its end", async () => {
    const handle = await executor().start({
      ...node(
        "process.stdin.once('data', (data) => { process.stdout.write(data); process.stdout.write('last'); process.exit(3); })",
      ),
      initialMessages: [{ id: 1 }],
    });
    const lines: string[] = [];
    for await (const { line } of handle.output) lines.push(line);
    expect(lines).toEqual(['{"id":1}', "last"]);
    expect(await handle.wait()).toEqual({ code: 3, signal: null });
  });

  it("reports a command that does not exist", async () => {
    const processes = executor();
    await expect(
      processes.start({ ...node(""), command: "memex-missing-command" }),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(processes.hasActiveProcesses()).toBe(false);
  });

  it("ends the process before it reports a failed first message", async () => {
    const processes = executor();
    const kill = vi.spyOn(process, "kill");
    await expect(
      processes.start({
        ...node("setInterval(() => {}, 1000)"),
        initialMessages: [1n],
      }),
    ).rejects.toThrow("BigInt");
    expect(processes.hasActiveProcesses()).toBe(false);
    expect(isAlive(-kill.mock.calls[0][0])).toBe(false);
  });

  it("ends the process when its signal aborts", async () => {
    const run = new AbortController();
    const handle = await executor().start({
      ...node("setInterval(() => {}, 1000)"),
      signal: run.signal,
    });
    run.abort();
    expect(await handle.wait()).toMatchObject({ signal: "SIGTERM" });
  });

  it("waits at shutdown until each process ended, and starts no other", async () => {
    const processes = executor();
    const { pid } = await processes.start(node("setInterval(() => {}, 1000)"));
    await runRuntimeEffect(processes.shutdown());
    expect(isAlive(pid!)).toBe(false);
    await expect(processes.start(node(""))).rejects.toThrow(
      "Provider runtime is shutting down",
    );
  });
});
