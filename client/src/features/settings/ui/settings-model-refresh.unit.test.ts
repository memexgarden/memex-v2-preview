import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type {
  AiRuntimeTaskKind,
  AiRuntimeTaskPreference,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";
import {
  SettingsViewLogic,
  type SettingsViewLogicDependencies,
} from "./settings-view-logic";

type App = Awaited<ReturnType<typeof setupSharedReadApp>>;

const connection: AiRuntimeConnection = {
  id: "c1",
  userId: "user-1",
  provider: "codex",
  authMode: "subscription",
  status: "connected",
  account: {},
  capabilities: {
    version: 1,
    provider: "codex",
    runtimeVersion: "1",
    adapterVersion: "1",
    capturedAt: "2026-01-01T00:00:00.000Z",
    supportedAuthModes: ["subscription"],
    sessionStateMode: "stateless",
    supportsSessionResume: false,
    supportsSteering: false,
    cancellationMode: "immediate",
    approvalMode: "unsupported",
    supportsMcp: false,
    supportsRemoteMcp: false,
    supportsLocalMcp: false,
    supportsNativeWeb: false,
    supportsShell: false,
    supportsFilesystem: false,
    supportsStructuredOutput: false,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const model: AiRuntimeModel = {
  id: "m1",
  name: "Model",
  provider: "codex",
  isDefault: true,
};

/** The provider runtime. The model list ends when the test says so. */
class HeldRuntime extends AiRuntimeClientService {
  readonly started = Promise.withResolvers<void>();
  readonly models = Promise.withResolvers<AiRuntimeModel[]>();
  connections: Effect.Effect<AiRuntimeConnection[], unknown> = Effect.succeed(
    [],
  );
  isOffline = false;

  override listConnectionsEffect() {
    return this.connections;
  }

  preference: AiRuntimeTaskPreference | null = null;

  override getTaskPreferenceEffect(taskKind: AiRuntimeTaskKind) {
    return this.isOffline
      ? Effect.fail(new TypeError("Failed to fetch"))
      : Effect.succeed(this.preference && { ...this.preference, taskKind });
  }

  override async deleteConnection() {
    throw new Error("The connection is in use");
  }

  override refreshConnectionModels() {
    this.started.resolve();
    return this.models.promise;
  }
}

/** Holds the next write of the user, and lets the reads before it pass. */
async function holdSave(app: App) {
  for (;;) {
    const held = app.holdNext("user_profiles");
    const request = await held.reached;
    if (request.method !== "GET") return held;
    held.release();
  }
}

async function openSettings() {
  const app = await setupSharedReadApp();
  const runtime = new HeldRuntime({ getAccessToken: async () => "token" });
  app.services.aiRuntime = runtime;
  const logic = new SettingsLogic({
    services: app.uiServices,
    storage: app.storage,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    initialInputs: {
      events: app.globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      userProfileImageService: app.uiServices.userProfileImage,
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const startRefresh = () =>
    logic.refreshAiRuntimeModels().then(
      () => "done",
      (error: unknown) => error,
    );
  const reports = () =>
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "settings-ai-runtime-models-refresh-failed",
    );
  const savedModels = async () => {
    const { rows } = await app.sql.query<{ models: AiRuntimeModel[] | null }>(
      "select settings #> array[$2, 'providerRuntime', 'connections', 'c1', 'availableModels'] as models from public.user_profiles where id = $1",
      [app.first.user.id, SETTINGS_CONFIG.aiChat.id],
    );
    return rows[0].models;
  };
  return { app, logic, runtime, startRefresh, reports, savedModels };
}

/** Starts a refresh and waits until it reads the model list. */
async function startRefresh() {
  const page = await openSettings();
  page.runtime.connections = Effect.succeed([connection]);
  const refresh = page.startRefresh();
  await page.runtime.started.promise;
  return { ...page, refresh };
}

it("shows and reports a failed removal of a connection one time", async () => {
  const { app, logic } = await openSettings();
  const view = new SettingsViewLogic({
    bgModules: app.bgModules,
    initialInputs: {
      settingsLogic: logic,
    } as Partial<SettingsViewLogicDependencies> as SettingsViewLogicDependencies,
  });
  view.removeAiProviderConnection({ provider: "codex", id: "c1" });
  await expect
    .poll(() => logic.state.aiConnectionErrors)
    .toEqual({ c1: "Could not remove this account. Try again." });
  await settled();
  expect(
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context ===
          "settings-ai-runtime-connection-removal-failed",
    ),
  ).toHaveLength(1);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("SettingsLogic model refresh", () => {
  it("saves the new list", async () => {
    const { logic, runtime, refresh, reports, savedModels } =
      await startRefresh();
    runtime.models.resolve([model]);
    expect(await refresh).toBe("done");
    expect(await savedModels()).toEqual([model]);
    expect(logic.state.aiRuntimeState).toBe("success");
    expect(reports()).toEqual([]);
  });

  it("loads the model choices and every model list again after a failure", async () => {
    const { logic, runtime, savedModels } = await openSettings();
    runtime.isOffline = true;
    logic.retryAiRuntimeLoad();
    await expect
      .poll(() => logic.state.aiRuntimeError)
      .toBe("Your model choices could not be loaded.");

    runtime.isOffline = false;
    runtime.preference = {
      taskKind: "chat",
      connectionId: connection.id,
      modelId: model.id,
      betaEnabled: true,
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    runtime.connections = Effect.succeed([connection]);
    runtime.models.resolve([model]);
    logic.retryAiRuntimeLoad();

    await expect.poll(savedModels).toEqual([model]);
    await expect.poll(() => logic.state.aiRuntimeState).toBe("success");
    expect(logic.state.aiRuntimeError).toBeNull();
    expect(logic.state.aiRuntimePreferences.chat).toEqual(runtime.preference);
  });

  it("shows and reports a failed read one time while the page is open", async () => {
    const { logic, runtime, refresh, reports } = await startRefresh();
    runtime.models.reject(new Error("read failed"));
    expect(await refresh).toMatchObject({
      message: "The models could not be loaded.",
      cause: { message: "read failed" },
    });
    expect(logic.state).toMatchObject({
      aiRuntimeState: "error",
      aiRuntimeError: "The models could not be loaded.",
    });
    await settled();
    expect(reports()).toHaveLength(1);
  });

  it("shows and reports a list that cannot be sorted", async () => {
    const { logic, runtime, refresh, reports } = await startRefresh();
    const broken = {
      ...model,
      get name(): string {
        throw new Error("bad name");
      },
    };
    runtime.models.resolve([broken, broken]);
    expect(await refresh).toMatchObject({ cause: { message: "bad name" } });
    expect(logic.state.aiRuntimeError).toBe("The models could not be loaded.");
    await settled();
    expect(reports()).toHaveLength(1);
  });

  it("reports nothing when the read fails after the page closes", async () => {
    const { logic, runtime, refresh, reports, savedModels } =
      await startRefresh();
    await logic.cleanup();
    runtime.models.reject(new Error("read failed"));
    await refresh;
    await settled();
    expect(reports()).toEqual([]);
    expect(await savedModels()).toBeNull();
  });

  it("reports nothing when the connections fail after the page closes", async () => {
    const page = await openSettings();
    const { logic, runtime, reports } = page;
    const started = Promise.withResolvers<void>();
    const connections = Promise.withResolvers<AiRuntimeConnection[]>();
    runtime.connections = Effect.tryPromise({
      try: () => {
        started.resolve();
        return connections.promise;
      },
      catch: (error) => error,
    });
    const refresh = page.startRefresh();
    await started.promise;
    const closing = logic.cleanup();
    connections.reject(new Error("connections failed"));
    await Promise.all([refresh, closing]);
    await settled();
    expect(reports()).toEqual([]);
  });

  it("shows and reports a failed save one time while the page is open", async () => {
    const { app, logic, runtime, refresh, reports } = await startRefresh();
    const saving = holdSave(app);
    runtime.models.resolve([model]);
    (await saving).fail(new Error("save failed"));
    expect(await refresh).not.toBe("done");
    expect(logic.state.aiRuntimeError).toBe("The models could not be loaded.");
    await settled();
    expect(reports()).toHaveLength(1);
  });

  it("finishes a started save after the page closes and reports its failure one time", async () => {
    const { app, logic, runtime, refresh, reports } = await startRefresh();
    const saving = holdSave(app);
    runtime.models.resolve([model]);
    const save = await saving;
    const closing = logic.cleanup();
    save.fail(new Error("save failed"));
    await closing;
    await refresh;
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    await settled();
    expect(reports()).toHaveLength(1);
  });

  it("reports a failed list and does not show it to the next account", async () => {
    const { app, logic, runtime, refresh, reports } = await startRefresh();
    await app.switchTo(app.second);
    app.globalLogic.acceptAuthenticatedUser(app.secondUser);
    runtime.models.reject(new Error("read failed"));
    expect(await refresh).toBe("done");
    expect(logic.state.aiRuntimeError).toBeNull();
    expect(reports()).toHaveLength(1);
  });
});
