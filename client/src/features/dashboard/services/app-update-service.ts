import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AppUpdateServiceInterface } from "./types";

const APP_SHELL_MANIFEST_URL = "/app-shell/manifest.json";
const APP_SHELL_MANIFEST_PROTOCOL_VERSION = 1;
const APP_SHELL_RESET_MESSAGE = "MEMEX_APP_SHELL_RESET";
const APP_SHELL_RESET_TIMEOUT_MS = 1_000;

/** Compares the running web build with the deployed one, and loads the latter. */
export class AppUpdateService implements AppUpdateServiceInterface {
  isUpdateAvailable(owner?: AbortSignal): Effect.Effect<boolean, unknown> {
    return Effect.gen(function* () {
      if (owner?.aborted) return yield* Effect.fail(owner.reason);
      // Only a built web app runs hashed scripts from its own web server.
      if (
        !window.location.protocol.startsWith("http") ||
        !document.querySelector('script[src^="/assets/"]')
      )
        return false;
      const scope = yield* Effect.abortSignal;
      const signal = owner ? combineSignals(owner, scope) : scope;
      const response = yield* Effect.tryPromise({
        try: () => fetch(APP_SHELL_MANIFEST_URL, { cache: "no-store", signal }),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `App shell manifest request failed with HTTP ${response.status}`,
          ),
        );
      }
      const manifest: {
        enabled?: boolean;
        protocolVersion?: number;
        entryUrls?: string[];
      } = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (error) => error,
      });
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      if (
        manifest.enabled === false ||
        manifest.protocolVersion !== APP_SHELL_MANIFEST_PROTOCOL_VERSION
      )
        return false;
      if (!manifest.entryUrls?.length) {
        return yield* Effect.fail(
          new Error("App shell manifest lists no entry scripts"),
        );
      }
      // Entry file names carry a content hash, so a new build renames them.
      return !manifest.entryUrls.every((entryUrl) =>
        document.querySelector(`script[src="${CSS.escape(entryUrl)}"]`),
      );
    }).pipe(Effect.scoped);
  }

  reload(): Effect.Effect<void, unknown> {
    return resetAppShellCache().pipe(
      Effect.flatMap(() =>
        Effect.try({
          try: () => window.location.reload(),
          catch: (error) => error,
        }),
      ),
    );
  }
}

/** Makes the app-shell service worker, where one runs, drop its cached page. */
export function resetAppShellCache(): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (!("serviceWorker" in navigator)) return;
    const registration = yield* Effect.tryPromise({
      try: () => navigator.serviceWorker.getRegistration(),
      catch: (error) => error,
    });
    const worker = registration?.active;
    if (!worker) return;
    const channel = yield* Effect.try({
      try: () => new MessageChannel(),
      catch: (error) => error,
    });
    let timeout: number | undefined;
    yield* Effect.callback<void, unknown>((resume) => {
      const done = () => resume(Effect.void);
      try {
        timeout = window.setTimeout(done, APP_SHELL_RESET_TIMEOUT_MS);
        channel.port1.onmessage = done;
        worker.postMessage({ type: APP_SHELL_RESET_MESSAGE }, [channel.port2]);
      } catch (error) {
        resume(Effect.fail(error));
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          window.clearTimeout(timeout);
          channel.port1.onmessage = null;
          channel.port1.close();
          channel.port2.close();
        }),
      ),
    );
  });
}
