import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function isIdleSleepEnabled(env) {
  const rawIdleMinutes = env.MEMEX_IDLE_SLEEP_MINUTES?.trim() ?? "";
  return (
    /^\d+$/.test(rawIdleMinutes) && Number.parseInt(rawIdleMinutes, 10) > 0
  );
}

function resolveIdleWakerEntryPath(env) {
  const explicitEntry = env.MEMEX_CORE_IDLE_WAKER_ENTRY?.trim();
  const errorHandlerEntry = env.MEMEX_CORE_ERROR_HANDLER_ENTRY?.trim();
  return (
    explicitEntry ||
    (errorHandlerEntry
      ? path.join(path.dirname(errorHandlerEntry), "core-idle-waker.js")
      : "")
  );
}

export const startIdleWakerIfEnabled = Effect.fnUntraced(function* (
  env,
  { resumeInterruptedSaves },
) {
  if (!isIdleSleepEnabled(env)) {
    return null;
  }
  const entryPath = resolveIdleWakerEntryPath(env);
  if (!entryPath || !existsSync(entryPath)) {
    console.warn(
      `[core] MEMEX_IDLE_SLEEP_MINUTES is set, but idle waker runtime was not found at ${entryPath || "(unset)"}`,
    );
    return null;
  }
  try {
    const mod = yield* guarded(io(() => import(pathToFileURL(entryPath).href)));
    if (typeof mod.startCoreIdleWaker === "function") {
      return yield* guarded(
        io(() => mod.startCoreIdleWaker(env, { resumeInterruptedSaves })),
      );
    }
  } catch (error) {
    console.warn(
      `[core] failed to start idle waker at ${entryPath}:`,
      error instanceof Error ? error.message : String(error),
    );
  }
  return null;
});

// With idle sleep on, core restarts itself once it served real work and then
// sat idle, which hands back the memory its loaded modules left behind. Only
// when a supervisor holds core's listening sockets, so requests that arrive
// during the restart wait instead of failing.
export const startIdleRestartIfEnabled = Effect.fnUntraced(
  function* (env, options) {
    if (!isIdleSleepEnabled(env)) {
      return null;
    }
    if (!options.socketActivated) {
      console.warn(
        "[core] MEMEX_IDLE_SLEEP_MINUTES is set, but no supervisor passed core its listening sockets (LISTEN_FDS); core will not restart itself when idle",
      );
      return null;
    }
    const entryPath = resolveIdleWakerEntryPath(env);
    if (!entryPath || !existsSync(entryPath)) {
      console.warn(
        `[core] MEMEX_IDLE_SLEEP_MINUTES is set, but the idle restart runtime was not found at ${entryPath || "(unset)"}`,
      );
      return null;
    }
    const mod = yield* io(() => import(pathToFileURL(entryPath).href));
    if (typeof mod.startCoreIdleRestart !== "function") {
      console.warn(
        `[core] MEMEX_IDLE_SLEEP_MINUTES is set, but ${entryPath} has no startCoreIdleRestart`,
      );
      return null;
    }
    return yield* io(() =>
      mod.startCoreIdleRestart({
        env,
        servers: options.servers,
        hasBackgroundTasks: options.hasBackgroundTasks,
        onIdle: options.onIdle,
      }),
    );
  },
);
