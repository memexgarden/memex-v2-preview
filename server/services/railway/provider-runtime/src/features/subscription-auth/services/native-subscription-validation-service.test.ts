import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import {
  ScriptedProcessExecutor,
  type ProcessScript,
} from "../../provider-models/utils/test-scripted-process";
import { NativeSubscriptionValidationService } from "./native-subscription-validation-service";

/** Provider output. Each file names the version, model and date. */
function capturedFrames(name: string): Record<string, unknown>[] {
  const url = new URL(
    `../../provider-execution/utils/__fixtures__/${name}`,
    import.meta.url,
  );
  return JSON.parse(readFileSync(url, "utf8")).frames;
}

function setup(script: ProcessScript) {
  const processes = new ScriptedProcessExecutor(script);
  const service = new NativeSubscriptionValidationService({
    processes,
    commands: { codex: "codex-bin", claude: "claude-bin", muse: "muse-bin" },
  });
  const validate = (provider: "codex" | "claude", signal?: AbortSignal) =>
    runRuntimeEffect(
      service.validate({
        provider,
        credential: "bundle",
        nativeHome: "/native/home",
        signal,
      }),
    );
  return { processes, validate };
}

const claudeAnswer = capturedFrames("claude-plain-answer-capture.json").map(
  (frame) => ({ channel: "stdout" as const, line: JSON.stringify(frame) }),
);
const claudeFailure =
  "Claude could not complete the connection validation request";

it("accepts a Claude connection that answers a request", async () => {
  const { processes, validate } = setup({
    prints: { lines: claudeAnswer, exitCode: 0 },
  });
  await expect(validate("claude")).resolves.toBeUndefined();
  expect(processes.running).toBe(0);
});

it.each([
  ["exits with an error after its answer", claudeAnswer, 1],
  ["exits without an answer", [], 0],
])("rejects a Claude connection that %s", async (_case, lines, exitCode) => {
  const { validate } = setup({ prints: { lines, exitCode } });
  await expect(validate("claude")).rejects.toThrow(claudeFailure);
});

it("releases Codex when it ends before the account answer", async () => {
  const initialized = capturedFrames(
    "codex-commentary-web-search-capture.json",
  ).find((frame) => frame.id === "initialize")!;
  const { processes, validate } = setup({
    answer: (message) => {
      if (message.method === "initialize")
        return [{ ...initialized, id: message.id }];
      if (message.method === "account/read") void end();
      return [];
    },
  });
  const start = processes.start.bind(processes);
  let end = () => undefined as void;
  processes.start = async (spec) => {
    const handle = await start(spec);
    end = () => handle.cancel();
    return handle;
  };
  await expect(validate("codex")).rejects.toThrow(
    "Codex connection validation ended without a provider response",
  );
  expect(processes.received.map((message) => message.method)).toEqual([
    "initialize",
    "initialized",
    "account/read",
  ]);
  expect(processes.running).toBe(0);
});

it("reports the cancellation of a validation that already has its answer", async () => {
  const controller = new AbortController();
  const { processes, validate } = setup({
    prints: { lines: claudeAnswer, exitCode: 0 },
  });
  controller.abort(new Error("The client disconnected"));
  await expect(validate("claude", controller.signal)).rejects.toThrow(
    "The client disconnected",
  );
  expect(processes.running).toBe(0);
});
