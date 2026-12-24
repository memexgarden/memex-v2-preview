import { expect, it, vi } from "vitest";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackgroundModules } from "@/features/core/live/background-worker/types";
import { initializeModules } from "./initialize-web-modules";

/** One module of the app. A test decides when, and how, its start ends. */
class TestModule extends Logic<Record<string, never>, Record<string, never>> {
  readonly starts: PromiseWithResolvers<void>[] = [];
  refreshForCurrentUser = vi.fn(async () => {});

  constructor(private readonly holds = false) {
    super({ deps: {}, initialState: {} });
  }

  protected async onInitialize(): Promise<void> {
    if (!this.holds) return;
    const start = Promise.withResolvers<void>();
    this.starts.push(start);
    await start.promise;
  }
}

function createModules(extra: Record<string, unknown> = {}) {
  const auth = new TestModule(true);
  const pageInteractions = new TestModule();
  const reports: [string, string][] = [];
  const modules = {
    auth,
    pageInteractions,
    ...extra,
  } as unknown as BackgroundModules;
  return {
    auth,
    pageInteractions,
    reports,
    open: (uid: string | null) =>
      initializeModules(modules, uid, (error, context) => {
        reports.push([(error as Error).message, context]);
      }),
  };
}

it("starts the modules for the next user when the start for the first one failed", async () => {
  const { auth, pageInteractions, open } = createModules();
  const first = open("reader-a");
  const second = open("reader-b");
  await vi.waitFor(() => expect(auth.starts).toHaveLength(1));
  auth.starts[0].reject(new Error("storage blocked"));

  await expect(first).rejects.toThrow("storage blocked");
  await vi.waitFor(() => expect(auth.starts).toHaveLength(2));
  auth.starts[1].resolve();
  await expect(second).resolves.toBeUndefined();
  expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledOnce();
});

it("skips a user that a newer one replaced during the wait", async () => {
  const { auth, pageInteractions, open } = createModules();
  const all = [open("reader-a"), open("reader-b"), open("reader-c")];
  await vi.waitFor(() => expect(auth.starts).toHaveLength(1));
  auth.starts[0].resolve();
  await Promise.all(all);

  expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledTimes(2);
  // The last user is ready, so the same user starts nothing again.
  await open("reader-c");
  expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledTimes(2);
});

it("shares one start between two calls for the same user", async () => {
  const { auth, pageInteractions, open } = createModules();
  const all = [open("reader-a"), open("reader-a")];
  await vi.waitFor(() => expect(auth.starts).toHaveLength(1));
  auth.starts[0].resolve();
  await Promise.all(all);

  expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledOnce();
});

it("reports a module that fails to start, and starts the others", async () => {
  const settings = new TestModule(true);
  // An on-demand module reports its own failure.
  const twitter = {
    initialize: async () => Promise.reject(new Error("chunk")),
  };
  const { auth, pageInteractions, reports, open } = createModules({
    settings,
    twitter,
  });
  const started = open("reader-a");
  await vi.waitFor(() => expect(auth.starts).toHaveLength(1));
  auth.starts[0].resolve();
  await vi.waitFor(() => expect(settings.starts).toHaveLength(1));
  settings.starts[0].reject(new Error("settings unreadable"));
  await started;

  expect(reports).toEqual([
    ["settings unreadable", "web-modules:settings.initialize"],
  ]);
  expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledOnce();
});

it("starts new modules for a user whose earlier modules are ready", async () => {
  for (const { auth, pageInteractions, open } of [
    createModules(),
    createModules(),
  ]) {
    const started = open("reader-a");
    await vi.waitFor(() => expect(auth.starts).toHaveLength(1));
    auth.starts[0].resolve();
    await started;
    expect(pageInteractions.refreshForCurrentUser).toHaveBeenCalledOnce();
  }
});
