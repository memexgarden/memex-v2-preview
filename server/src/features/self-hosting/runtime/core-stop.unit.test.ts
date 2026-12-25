import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { stopParts } from "../../../../launcher/core-stop.mjs";

afterEach(() => vi.restoreAllMocks());

const succeeds = { name: "server", finish: Effect.void };

it("reports a part that failed to stop, without the text of its error", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

  const exitCode = await Effect.runPromise(
    stopParts({
      stages: [
        [succeeds],
        [{ name: "auth", finish: Effect.fail(new TypeError("password")) }],
      ],
      background: [],
      limitMs: 1_000,
    }),
  );

  expect(exitCode).toBe(1);
  expect(log.mock.calls).toEqual([
    ["[core] auth failed to stop:", "TypeError"],
  ]);
});

it("names a background part that it cut", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

  const exitCode = await Effect.runPromise(
    stopParts({
      stages: [[succeeds]],
      background: [{ name: "backup", finish: Effect.never }],
      limitMs: 20,
    }),
  );

  expect(exitCode).toBe(1);
  expect(log.mock.calls).toEqual([
    ["[core] stop reached its limit of 20 ms; cut before the end: backup"],
  ]);
});
