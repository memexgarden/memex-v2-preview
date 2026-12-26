import { build } from "esbuild";
import type { Effect as EffectModule, Fiber as FiberModule } from "effect";
import { type Browser, type BrowserContext, chromium } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { AuthExtensionSessionLinkStorage } from "./auth-extension-session-link-storage";

declare const Effect: typeof EffectModule;
declare const Fiber: typeof FiberModule;
declare const linkStorage: AuthExtensionSessionLinkStorage;
/** Work that records a session, but waits until the test lets it go. */
declare const waitingWork: () => {
  work: EffectModule.Effect<void>;
  started: Promise<void>;
  finish: () => void;
};
declare let first: { work: { finish: () => void }; result: Promise<unknown> };

const HTTPS_PAGE = "https://localhost/";
/** A browser has no Web Locks there. */
const HTTP_PAGE = "http://memex.test/";

let browser: Browser;
let context: BrowserContext;
let script: string;

beforeAll(async () => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { Effect, Fiber } from "effect";
        import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
        import { AuthExtensionSessionLinkStorage } from "./auth-extension-session-link-storage";
        const linkStorage = new AuthExtensionSessionLinkStorage({
          storage: new WebChromeLocalStorage({ storage: localStorage }),
          locks: navigator.locks,
        });
        const waitingWork = () => {
          const start = Promise.withResolvers();
          const answer = Promise.withResolvers();
          const work = Effect.gen(function* () {
            start.resolve();
            yield* Effect.promise(() => answer.promise);
            yield* Effect.promise(() => linkStorage.setLinkedSessionId("session-1"));
          });
          return { work, started: start.promise, finish: answer.resolve };
        };
        Object.assign(globalThis, { Effect, Fiber, linkStorage, waitingWork });
      `,
    },
    tsconfig: new URL("../../../../tsconfig.json", import.meta.url).pathname,
    define: { "import.meta.env": "{}" },
    bundle: true,
    write: false,
  });
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({
    channel: process.env.GITHUB_ACTIONS === "true" ? "chrome" : undefined,
  });
});
afterAll(() => browser?.close());

beforeEach(async () => {
  context = await browser.newContext();
  await context.route("**/*", (route) =>
    route.fulfill({ body: "<html></html>", contentType: "text/html" }),
  );
});
afterEach(() => context.close());

/** The tabs share the stored values and the locks of one browser profile. */
async function openTab(url = HTTPS_PAGE) {
  const tab = await context.newPage();
  await tab.goto(url);
  await tab.addScriptTag({ content: script });
  return tab;
}

it("lets the next tab in after a success and after an error", async () => {
  const [tab, nextTab] = [await openTab(), await openTab()];
  const runNext = () =>
    nextTab.evaluate(() =>
      Effect.runPromise(linkStorage.runInOneTab(Effect.succeed("next"))),
    );

  const success = await tab.evaluate(() =>
    Effect.runPromise(linkStorage.runInOneTab(Effect.succeed("linked"))),
  );
  expect([success, await runNext()]).toEqual(["linked", "next"]);

  const failure = await tab.evaluate(() =>
    Effect.runPromise(
      linkStorage.runInOneTab(Effect.fail(new Error("offline"))),
    ).catch((error: Error) => error.message),
  );
  expect([failure, await runNext()]).toEqual(["offline", "next"]);
});

it.each([
  { page: "with locks", url: HTTPS_PAGE, locks: 1 },
  { page: "without HTTPS", url: HTTP_PAGE, locks: 0 },
])(
  "records a started link after a stop on a page $page",
  async ({ url, locks }) => {
    const tab = await openTab(url);

    const result = await tab.evaluate(async () => {
      const heldLocks = async () =>
        (await navigator.locks?.query())?.held?.length ?? 0;
      const { work, started, finish } = waitingWork();
      const run = Effect.runFork(linkStorage.runInOneTab(work));
      await started;
      const during = await heldLocks();
      const stopped = Effect.runPromise(Fiber.interrupt(run));
      finish();
      await stopped;
      return { during, stored: { ...localStorage } };
    });

    expect(result).toEqual({
      during: locks,
      stored: {
        "memex-ext-memex-auth-extension-link-session-v1": '"session-1"',
      },
    });
    const next = await openTab(url);
    await expect(
      next.evaluate(() =>
        Effect.runPromise(linkStorage.runInOneTab(Effect.succeed("next"))),
      ),
    ).resolves.toBe("next");
  },
);

// The wait is the real limit of 10 seconds.
it("fails without the work when another tab keeps the lock too long", async () => {
  const [tab, lateTab] = [await openTab(), await openTab()];
  await tab.evaluate(async () => {
    const { work, started, finish } = waitingWork();
    const result = Effect.runPromise(linkStorage.runInOneTab(work));
    Object.assign(globalThis, { first: { work: { finish }, result } });
    await started;
  });

  const late = await lateTab.evaluate(async () => {
    let hasStarted = false;
    const error = await Effect.runPromise(
      linkStorage.runInOneTab(
        Effect.sync(() => {
          hasStarted = true;
        }),
      ),
    ).catch(({ name }: Error) => name);
    return { error, hasStarted, stored: { ...localStorage } };
  });

  expect(late).toEqual({
    error: "TimeoutError",
    hasStarted: false,
    stored: {},
  });
  await tab.evaluate(async () => {
    first.work.finish();
    await first.result;
  });
  await expect(
    lateTab.evaluate(() =>
      Effect.runPromise(linkStorage.runInOneTab(Effect.succeed("next"))),
    ),
  ).resolves.toBe("next");
}, 30_000);
