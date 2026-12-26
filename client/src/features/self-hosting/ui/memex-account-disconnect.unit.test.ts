import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import type { InstanceMemexServices } from "@app/common/features/self-hosting/utils/feature-settings";
import { FeatureSettingsGlobalPlugin } from "./feature-settings-global-plugin";

const ORIGIN = "https://memex.example";
const ACCOUNT: InstanceMemexServices = { balanceMicros: 5, kind: null };
const DISCONNECTED: InstanceMemexServices = { balanceMicros: null, kind: null };

async function setup() {
  const session = Promise.withResolvers<{ accessToken: string }>();
  const getCurrentSession = vi
    .fn()
    .mockResolvedValueOnce({ accessToken: "token-1" })
    .mockReturnValue(session.promise);
  const disconnectMemexServices = vi.fn(
    (): Effect.Effect<void, Error> => Effect.void,
  );
  const plugin = new FeatureSettingsGlobalPlugin({
    services: {
      adminUpdate: {
        getMemexServices: () => Effect.succeed(ACCOUNT),
        disconnectMemexServices,
      },
      auth: { getCurrentSession },
    },
    api: {
      background: { errorHandling: { events: { emitDetached: vi.fn() } } },
    },
  } as never);
  await plugin.initialize();
  onTestFinished(() => plugin.cleanup());
  await plugin.reader.ensureMemexAccount(ORIGIN);
  const account = () => plugin.state.memexAccountByOrigin[ORIGIN];
  expect(account()).toEqual(ACCOUNT);
  return { plugin, session, disconnectMemexServices, account };
}

it("sends an accepted disconnect after the page stops waiting", async () => {
  const { plugin, session, disconnectMemexServices, account } = await setup();
  const page = Effect.runFork(
    plugin.reader.disconnectMemexAccountEffect(ORIGIN),
  );
  expect(account()).toEqual(DISCONNECTED);

  const closed = Effect.runPromise(Fiber.interrupt(page));
  session.resolve({ accessToken: "token-2" });
  await closed;
  expect(disconnectMemexServices).toHaveBeenCalledTimes(1);
  expect(account()).toEqual(DISCONNECTED);
});

it("shows the account again when the disconnect fails", async () => {
  const { plugin, session, disconnectMemexServices, account } = await setup();
  disconnectMemexServices.mockReturnValueOnce(
    Effect.fail(new Error("offline")),
  );
  session.resolve({ accessToken: "token-2" });
  await expect(
    Effect.runPromise(plugin.reader.disconnectMemexAccountEffect(ORIGIN)),
  ).rejects.toThrow("offline");
  expect(account()).toEqual(ACCOUNT);
});
