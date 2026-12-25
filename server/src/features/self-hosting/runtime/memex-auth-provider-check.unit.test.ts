import path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";

const ENTRY = path.resolve(
  __dirname,
  "../../../../services/railway/auth/setup-provider-verification.mjs",
);
const ORIGIN = "https://memex.example";

interface ProviderVerification {
  start: (input: object) => Effect.Effect<Response, unknown>;
  status: (id: string) => Response;
  handleCallback: (request: Request) => Effect.Effect<Response, unknown>;
}

it("reports a failed credential check when the provider does not answer", async () => {
  const { createSetupProviderVerification } = (await import(
    /* @vite-ignore */ pathToFileURL(ENTRY).href
  )) as {
    createSetupProviderVerification: (origin: string) => ProviderVerification;
  };
  const verification = createSetupProviderVerification(ORIGIN);
  const started = await Effect.runPromise(
    verification.start({
      provider: "google",
      clientId: "test-client",
      clientSecret: "test-secret",
    }),
  );
  const { id } = (await started.json()) as { id: string };
  const askProvider = vi.fn(() => new Promise(() => {}));
  vi.stubGlobal("fetch", askProvider);
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const answer = Effect.runPromise(
    verification.handleCallback(
      new Request(`${ORIGIN}/api/v1/auth/callback?code=code&state=${id}`),
    ),
  );
  await vi.waitFor(() => expect(askProvider).toHaveBeenCalledOnce());
  expect(await verification.status(id).json()).toEqual({ status: "checking" });
  await vi.advanceTimersByTimeAsync(10_000);

  expect((await answer).status).toBe(400);
  expect(await verification.status(id).json()).toEqual({ status: "failed" });
});
