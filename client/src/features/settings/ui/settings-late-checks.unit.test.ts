import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AdminUpdateService } from "@/features/self-hosting/services/admin-update-service";
import { attempt } from "@/features/self-hosting/utils/attempt";
import type { AdminStatus } from "@/features/self-hosting/services/types";
import { SettingsLogic } from "./logic";

/** The server of the instance. It answers when the test says so. */
class HeldAdminServer extends AdminUpdateService {
  readonly asked: PromiseWithResolvers<AdminStatus | null>[] = [];

  override status() {
    const answer = Promise.withResolvers<AdminStatus | null>();
    this.asked.push(answer);
    return attempt(() => answer.promise);
  }
}

/** The provider runtime. A validation ends when the test says so. */
class HeldRuntime extends AiRuntimeClientService {
  readonly validations: PromiseWithResolvers<AiRuntimeConnection>[] = [];
  preferenceReads = 0;

  override validateConnection() {
    const answer = Promise.withResolvers<AiRuntimeConnection>();
    this.validations.push(answer);
    return answer.promise;
  }

  override getTaskPreferenceEffect() {
    return Effect.sync(() => {
      this.preferenceReads++;
      return null;
    });
  }
}

/** The settings page of an instance, for the first of two accounts. */
async function openSettings() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic } = app;
  const runtime = new HeldRuntime({ getAccessToken: async () => "token" });
  app.services.aiRuntime = runtime;
  const adminServer = new HeldAdminServer();
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () =>
      new SettingsLogic({
        services: { ...app.uiServices, adminUpdate: adminServer },
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: app.uiServices.userProfileImage,
          instanceAdminContext: {
            publicOrigin: "https://memex.example",
            userId: app.firstUser.id,
          },
        },
      }),
  );
  const started = logic.initialize();
  await vi.waitFor(() => expect(adminServer.asked).toHaveLength(1));
  return {
    logic,
    runtime,
    failures,
    adminServer,
    /** Ends the first admin check and the other reads of the page. */
    finishStart: async () => {
      adminServer.asked[0].resolve({});
      await started;
      failures.length = 0;
    },
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    startValidation: async () => {
      const validation = logic.validateAiRuntimeConnection("c1");
      await vi.waitFor(() => expect(runtime.validations).toHaveLength(1));
      return { validation, reply: runtime.validations[0] };
    },
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("the check of the instance admin", () => {
  it("opens the admin access only on the answer of the server", async () => {
    const page = await openSettings();
    expect(page.logic.state.instanceAdminAccess).toBeNull();
    page.adminServer.asked[0].resolve({});
    await vi.waitFor(() =>
      expect(page.logic.state.instanceAdminAccess).toBe(true),
    );

    const refused = page.logic.checkInstanceAdminAccess();
    expect(page.logic.state.instanceAdminAccess).toBeNull();
    await vi.waitFor(() => expect(page.adminServer.asked).toHaveLength(2));
    page.adminServer.asked[1].resolve(null);
    await refused;
    expect(page.logic.state.instanceAdminAccess).toBe(false);
    expect(page.logic.state.instanceAdminAccessError).toBe(false);
  }, 15000);

  it("does not open the access for the next account", async () => {
    const page = await openSettings();
    await page.signInSecond();
    page.adminServer.asked[0].resolve({});
    await settled();

    expect(page.logic.state.instanceAdminAccess).toBeNull();
  }, 15000);

  it("keeps the access of the newest check", async () => {
    const page = await openSettings();
    await page.finishStart();
    const earlier = page.logic.checkInstanceAdminAccess();
    await vi.waitFor(() => expect(page.adminServer.asked).toHaveLength(2));
    const newest = page.logic.checkInstanceAdminAccess();
    await vi.waitFor(() => expect(page.adminServer.asked).toHaveLength(3));

    page.adminServer.asked[2].resolve(null);
    await newest;
    page.adminServer.asked[1].resolve({});
    await earlier;

    expect(page.logic.state.instanceAdminAccess).toBe(false);
  }, 15000);

  it("closes the access and reports a check that throws", async () => {
    const page = await openSettings();
    await page.finishStart();
    page.adminServer.status = () =>
      attempt(() => {
        throw new Error("no fetch");
      });
    await page.logic.checkInstanceAdminAccess();

    expect(page.logic.state.instanceAdminAccess).toBe(false);
    expect(page.logic.state.instanceAdminAccessError).toBe(true);
    expect(page.failures).toEqual(["settings-instance-admin-access"]);
  }, 15000);
});

describe("the validation of a provider connection", () => {
  it("shows and reports a failure one time", async () => {
    const page = await openSettings();
    await page.finishStart();
    const { validation, reply } = await page.startValidation();
    reply.reject(new Error("The sign-in expired"));
    await validation;

    expect(page.logic.state.aiConnectionErrors).toEqual({
      c1: "Could not check this account. Try again.",
    });
    expect(page.logic.state.aiRuntimeValidatingConnections.c1).toBe(false);
    expect(page.failures).toEqual(["settings-ai-runtime-validation-failed"]);
  }, 15000);

  it("does not show the next account a failure and reads nothing for it", async () => {
    const page = await openSettings();
    await page.finishStart();
    const { validation, reply } = await page.startValidation();
    await page.signInSecond();
    const { preferenceReads } = page.runtime;
    reply.reject(new Error("The sign-in expired"));
    await validation;

    expect(page.logic.state.aiConnectionErrors).toEqual({});
    expect(page.runtime.preferenceReads).toBe(preferenceReads);
    expect(page.failures).toEqual(["settings-ai-runtime-validation-failed"]);
  }, 15000);

  it("reports a failure after the page closes", async () => {
    const page = await openSettings();
    await page.finishStart();
    const { validation, reply } = await page.startValidation();
    const closed = page.logic.cleanup();
    reply.reject(new Error("The sign-in expired"));
    await Promise.all([validation, closed]);

    await vi.waitFor(() =>
      expect(page.failures).toEqual(["settings-ai-runtime-validation-failed"]),
    );
  }, 15000);
});
