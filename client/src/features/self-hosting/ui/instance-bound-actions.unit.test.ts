// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import { AdminUpdateService } from "../services/admin-update-service";
import { FeatureSettingsGlobalPlugin } from "./feature-settings-global-plugin";
import { FeatureSettingsLogic } from "./feature-settings-logic";
import { SelfHostingAdminLogic } from "./self-hosting-admin-logic";

const ORIGIN_A = "https://alpha.memex.example";
const ORIGIN_B = "https://beta.memex.example";
const VERIFICATION = "/api/setup/provider-verification";
const auth = {
  refreshIdToken: async () => ({ accessToken: "token-1" }),
} as unknown as Pick<AuthServiceInterface, "refreshIdToken">;
const cleanups: Array<() => Promise<void>> = [];

const featureSettings = {
  startedAt: 1,
  memexServices: { connected: false },
  signIn: { clientIds: { google: "google-id" } },
};

/** The network of two instances. A test can hold the answer of a request. */
function setupInstances() {
  const answers = new Map<string, (init?: RequestInit) => Promise<Response>>();
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const { origin, pathname } = new URL(url);
      const method = init?.method ?? "GET";
      requests.push(`${method} ${origin}${pathname}`);
      const answer = answers.get(`${method} ${pathname}`);
      if (answer) return answer(init);
      if (pathname.endsWith("/status")) {
        return Promise.resolve(
          Response.json({ capabilities: {}, operations: null }),
        );
      }
      if (pathname.endsWith("/backups")) {
        return Promise.resolve(Response.json({ settings: null, backups: [] }));
      }
      return Promise.resolve(Response.json(featureSettings));
    }),
  );
  const hold = (request: string) => {
    const response = Promise.withResolvers<Response>();
    const signals: Array<AbortSignal | null | undefined> = [];
    answers.set(request, (init) => {
      signals.push(init?.signal);
      init?.signal?.addEventListener("abort", () =>
        response.reject(init.signal?.reason),
      );
      return response.promise;
    });
    return { ...response, signals };
  };
  const captureError = vi.fn();
  const errorHandling = {
    events: { emitDetached: captureError },
  } as unknown as ErrorHandlingBackgroundRemoteInterface;
  const adminUpdate = new AdminUpdateService();
  const plugin = new FeatureSettingsGlobalPlugin({
    services: { adminUpdate, auth: { getCurrentSession: auth.refreshIdToken } },
    api: { background: { errorHandling } },
  } as never);
  cleanups.push(() => plugin.cleanup());
  const writes = () => requests.filter((request) => !request.startsWith("GET"));
  return { hold, captureError, errorHandling, adminUpdate, plugin, writes };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("SelfHostingAdminLogic", () => {
  async function setup() {
    const instances = setupInstances();
    await instances.plugin.initialize();
    const inputs = (publicOrigin: string) =>
      ({ auth, runtime: { instanceId: publicOrigin, publicOrigin } }) as never;
    const logic = new SelfHostingAdminLogic({
      errorHandling: instances.errorHandling,
      features: instances.plugin.reader,
      initialInputs: inputs(ORIGIN_A),
    });
    cleanups.push(() => logic.cleanup());
    await logic.initialize();
    await settle();
    const show = (origin: string) => logic.receiveInputs(inputs(origin));
    return { ...instances, logic, show };
  }

  it.each([
    ["update", "POST /api/admin/updates/request", "requestUpdate"],
    ["backup", "POST /api/admin/backups", "requestBackup"],
  ] as const)(
    "reports a failed %s one time after the page closes",
    async (action, request, run) => {
      const { logic, hold, captureError } = await setup();
      const response = hold(request);
      const running = logic[run]();
      await settle();
      await logic.cleanup();
      response.resolve(
        Response.json({ message: "Disk full" }, { status: 500 }),
      );
      await running;
      await settle();
      expect(captureError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          error: expect.objectContaining({ message: "Disk full", status: 500 }),
          options: {
            context: `instance-admin-${action}`,
            errorClass: "yellow",
          },
        }),
      );
    },
  );

  it("ends an update request without an answer, and sends it one time", async () => {
    const { logic, hold, writes } = await setup();
    hold("POST /api/admin/updates/request");
    const running = logic.requestUpdate();
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    await running;
    expect(logic.state.error?.message).toMatch(/did not answer in time/);
    expect(writes()).toEqual([`POST ${ORIGIN_A}/api/admin/updates/request`]);
  });

  it("reports a failed update of the previous instance and does not show it", async () => {
    const { logic, hold, show, captureError, writes } = await setup();
    const response = hold("POST /api/admin/updates/request");
    const first = logic.requestUpdate();
    await settle();
    show(ORIGIN_B);
    const second = logic.requestUpdate();
    await settle();
    // The running update of the first instance does not block the second one.
    expect(writes()).toEqual([
      `POST ${ORIGIN_A}/api/admin/updates/request`,
      `POST ${ORIGIN_B}/api/admin/updates/request`,
    ]);
    expect(captureError).not.toHaveBeenCalled();
    response.reject(new Error("Update failed"));
    await Promise.all([first, second]);
    expect(captureError).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "recovery key",
      "GET /api/admin/backups/recovery-key",
      "downloadRecoveryKey",
    ],
    ["diagnostics", "GET /api/admin/diagnostics", "downloadDiagnostics"],
  ] as const)(
    "stops a %s download when the instance changes",
    async (_, request, run) => {
      const { logic, hold, show, captureError } = await setup();
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => undefined);
      const response = hold(request);
      const running = logic[run]();
      await settle();
      show(ORIGIN_B);
      expect(response.signals[0]?.aborted).toBe(true);
      await running;
      expect(click).not.toHaveBeenCalled();
      expect(captureError).not.toHaveBeenCalled();
      expect(logic.state).toMatchObject({
        activeAction: null,
        error: null,
        recoveryKeyState: "pristine",
        diagnosticsState: "pristine",
      });
    },
  );
});

describe("FeatureSettingsLogic", () => {
  async function setup() {
    const instances = setupInstances();
    await instances.plugin.initialize();
    vi.spyOn(window, "open").mockReturnValue({
      close: vi.fn(),
      location: { replace: vi.fn() },
    } as never);
    const logic = new FeatureSettingsLogic({
      adminUpdate: instances.adminUpdate,
      errorHandling: instances.errorHandling,
      features: instances.plugin.reader,
      initialInputs: { auth, publicOrigin: ORIGIN_A },
    });
    cleanups.push(() => logic.cleanup());
    await logic.initialize();
    await settle();
    const { confirmation } = logic.plugins;
    cleanups.push(async () => unmount());
    const unmount = confirmation.mountDialog();
    const verification = instances.hold(`GET ${VERIFICATION}`);
    const verify = async () => {
      logic.openConnection("google");
      logic.setConnectionKey("alpha-secret");
      logic.verifyCredentials();
      await settle();
    };
    const show = (publicOrigin: string) =>
      logic.receiveInputs({ auth, publicOrigin });
    return { ...instances, logic, confirmation, verification, verify, show };
  }

  it("does not save credentials of the previous instance on the new one", async () => {
    const { logic, verification, verify, show, writes, captureError } =
      await setup();
    await verify();
    expect(writes()).toEqual([`POST ${ORIGIN_A}${VERIFICATION}`]);
    show(ORIGIN_B);
    verification.resolve(Response.json({ status: "verified" }));
    await settle();
    expect(writes()).toEqual([`POST ${ORIGIN_A}${VERIFICATION}`]);
    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state).toMatchObject({
      connection: null,
      connectionKey: "",
      verifying: false,
    });
  });

  it("reports a failed save of verified credentials after the page closes", async () => {
    const { logic, hold, verification, verify, writes, captureError } =
      await setup();
    const save = hold("PUT /api/admin/features");
    await verify();
    verification.resolve(Response.json({ status: "verified" }));
    await settle();
    await logic.cleanup();
    save.reject(new Error("Save failed"));
    await settle();
    expect(writes().at(-1)).toBe(`PUT ${ORIGIN_A}/api/admin/features`);
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: new Error("Save failed") }),
    );
  });

  it.each(["removeApiKey", "removeConnection"] as const)(
    "%s closes its question when the instance changes",
    async (remove) => {
      const { logic, confirmation, show, writes } = await setup();
      logic.openConnection("google");
      const removing = logic[remove]();
      await settle();
      expect(confirmation.state.request).not.toBeNull();
      show(ORIGIN_B);
      expect(confirmation.state.request).toBeNull();
      confirmation.confirm();
      await removing;
      await settle();
      expect(writes()).toEqual([]);
    },
  );

  it("keeps a failed key save of the previous instance off the new one", async () => {
    const { logic, hold, show, captureError } = await setup();
    const save = hold("PUT /api/admin/features");
    logic.setApiKey("alpha-key");
    logic.saveApiKey({ preventDefault: () => undefined });
    await settle();
    show(ORIGIN_B);
    logic.setApiKey("beta-key");
    save.reject(new Error("Save failed"));
    await settle();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      apiKey: "beta-key",
      error: null,
      savingKey: false,
    });
  });

  it("reports a failed restart after the page closes", async () => {
    const { logic, hold, captureError } = await setup();
    const restart = hold("POST /api/admin/restart");
    const running = logic.restart("ai");
    await settle();
    await logic.cleanup();
    restart.reject(new Error("Restart failed"));
    await running;
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
