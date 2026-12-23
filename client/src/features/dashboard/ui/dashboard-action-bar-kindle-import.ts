import { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { KindleImportSettings } from "@app/common/features/books/types";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  type DashboardActionBarState,
  getKindleImportSettingsState,
} from "../utils/dashboard-action-bar-state";

type KindleImportStatus = Awaited<
  ReturnType<ExtUIContextType["bgModules"]["kindleImport"]["getStatus"]>
>;

/**
 * What the Kindle import functions of the dashboard action bar receive from
 * `DashboardActionBarLogic`. The Logic keeps the state and the lifetime, and
 * each function takes only the members it uses.
 */
export interface ActionBarKindleImportCore {
  readonly deps: Pick<
    ExtUIContextType,
    "services" | "globalLogic" | "bgModules"
  >;
  /** The user whose Kindle import status was read, so no user is read twice. */
  readonly statusUser: { id: string | null };
  getStatusRequest: () => LatestRequest;
  getState: () => DashboardActionBarState;
  setState: (updates: Partial<DashboardActionBarState>) => void;
  getInputs: () => Pick<ExtUIContextType, "uiCapabilities"> & {
    userKindleImportConfig?: KindleImportSettings | null;
  };
  executeTask: (
    name: TaskName<DashboardActionBarState>,
    task: () => Promise<void>,
  ) => Promise<void>;
}

type StatusRequestCore = Pick<
  ActionBarKindleImportCore,
  "getStatusRequest" | "getState" | "setState"
>;

/** Stops the Kindle import status read and clears its running state. */
export function cancelKindleImportStatusRead(core: StatusRequestCore): void {
  core.getStatusRequest().cancel();
  if (core.getState().kindleImportStatusState === "running") {
    core.setState({
      kindleImportStatusState: "pristine",
      kindleImportStatusError: null,
    });
  }
}

export function getGlobalKindleImportSettings(
  core: Pick<ActionBarKindleImportCore, "deps">,
  userKindleImportConfig: KindleImportSettings | null | undefined,
): KindleImportSettings | null {
  return (
    userKindleImportConfig ??
    core.deps.globalLogic.plugins.settings.state.settings?.kindleImport
      ?.config ??
    null
  );
}

/** Shows the Kindle import settings of the profile, if it has them. */
export function syncKindleImportSettingsFromGlobalState(
  core: StatusRequestCore &
    Pick<ActionBarKindleImportCore, "deps" | "getInputs">,
): KindleImportSettings | null {
  const userKindleImportConfig =
    core.getInputs().userKindleImportConfig !== undefined
      ? core.getInputs().userKindleImportConfig
      : core.deps.globalLogic.state.user?.settings?.kindleImport?.config;
  const settings = getGlobalKindleImportSettings(core, userKindleImportConfig);
  if (!settings) {
    return null;
  }

  cancelKindleImportStatusRead(core);
  core.setState(
    getKindleImportSettingsState({ settings, current: core.getState() }),
  );
  return settings;
}

function applyKindleImportStatus(
  core: Pick<ActionBarKindleImportCore, "getState" | "setState">,
  status: KindleImportStatus,
): void {
  core.setState(
    getKindleImportSettingsState({
      settings: status.settings,
      fallback: {
        isSyncing: status.isSyncing,
        lastError: status.lastError,
        needsReauth: status.needsReauth,
      },
      current: core.getState(),
    }),
  );
}

/** Shows each Kindle import status that the background sends until `signal` aborts. */
export function listenToKindleImportStatus(
  core: StatusRequestCore & Pick<ActionBarKindleImportCore, "deps">,
  signal: AbortSignal,
): () => void {
  return core.deps.bgModules.kindleImport.events.listen((event) => {
    if (signal.aborted) return;
    if (event.type === "statusChanged") {
      cancelKindleImportStatusRead(core);
      applyKindleImportStatus(core, event.state);
    }
  });
}

async function refreshKindleImportStatus(
  core: StatusRequestCore &
    Pick<ActionBarKindleImportCore, "deps" | "statusUser">,
): Promise<void> {
  const userId = core.deps.globalLogic.state.user?.id;
  if (!userId) {
    return;
  }
  const requestSignal = core.getStatusRequest().start();
  if (requestSignal.aborted) {
    return;
  }
  core.statusUser.id = userId;
  core.setState({
    kindleImportStatusState: "running",
    kindleImportStatusError: null,
  });

  const outcome = await runTask({
    name: "kindleImportStatus",
    signal: requestSignal,
    deps: core.deps,
    task: () =>
      Effect.tryPromise({
        try: async () => {
          const status = await core.deps.bgModules.kindleImport.getStatus();
          if (requestSignal.aborted) return;
          applyKindleImportStatus(core, status);
        },
        catch: (error) => error,
      }),
  });

  if (requestSignal.aborted || outcome.kind === "interrupted") {
    return;
  }

  if (outcome.kind === "success") {
    core.setState({
      kindleImportStatusState: "success",
      kindleImportStatusError: null,
    });
    return;
  }

  const error =
    outcome.kind === "error" ? outcome.error : new Error(outcome.message);
  core.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "Failed to read the Kindle import status",
      errorClass: "yellow",
    },
  });
  core.setState({
    kindleImportStatusState: "error",
    kindleImportStatusError: outcome.message,
  });
}

/**
 * The profile carries the Kindle import settings, and status changes
 * arrive as events. Without profile settings the status is read, only
 * when the Kindle import beta is on for the user. Runs at mount and again
 * for a user who arrives after mount.
 */
export function readKindleImportStateForUser(
  core: StatusRequestCore &
    Pick<ActionBarKindleImportCore, "deps" | "statusUser" | "getInputs">,
): void {
  const user = core.deps.globalLogic.state.user;
  if (user == null || user.id === core.statusUser.id) {
    return;
  }
  cancelKindleImportStatusRead(core);
  if (syncKindleImportSettingsFromGlobalState(core)) {
    core.statusUser.id = user.id;
    return;
  }
  const isKindleImportEnabled = isFeatureFlagEnabled({
    flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
    config: user.settings?.featureFlags?.config,
    context: createFeatureFlagAccessContext({
      user,
      runtimeConfig: core.deps.services.runtimeConfig,
    }),
  });
  if (isKindleImportEnabled) {
    void refreshKindleImportStatus(core);
  }
}

/** Asks the extension for a Kindle sync now, once at a time. */
export function syncKindleImportNow(
  core: Pick<
    ActionBarKindleImportCore,
    "deps" | "getState" | "setState" | "getInputs" | "executeTask"
  >,
): void {
  if (core.getState().isKindleImportSyncing) {
    return;
  }

  core.setState({ isKindleImportSyncing: true });
  void core.executeTask("requestKindleImportSync", async () => {
    try {
      await core.getInputs().uiCapabilities.kindleImport.forceSync({
        bgModules: core.deps.bgModules,
        bridgeService: core.deps.services.kindleImportBridge,
        marketplaceDomain:
          core.getState().kindleImportMarketplaceDomain ?? undefined,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's Kindle sync is logged also after the action bar closes.
      core.deps.services.logger.error("Failed to sync Kindle import", {
        error,
      });
      core.setState({ isKindleImportSyncing: false });
      throw error;
    }
  });
}

/**
 * Starts the Amazon login of the Kindle import in the extension. A failure
 * goes to `showStartError` and fails the `kindleImportStart` task.
 */
export function startKindleImportLoginFlow(
  core: Pick<
    ActionBarKindleImportCore,
    "deps" | "getState" | "getInputs" | "executeTask"
  >,
  showStartError: (message: string) => void,
): Promise<void> {
  return core.executeTask("kindleImportStart", async () => {
    const { uiCapabilities } = core.getInputs();
    try {
      await uiCapabilities.kindleImport.startLoginFlow({
        bgModules: core.deps.bgModules,
        bridgeService: core.deps.services.kindleImportBridge,
        marketplaceDomain:
          core.getState().kindleImportMarketplaceDomain ?? undefined,
        syncsPerDay: uiCapabilities.kindleImport.defaultSyncsPerDay,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's Kindle login start is logged also after the action bar closes.
      core.deps.services.logger.error("Failed to start Kindle login flow", {
        error,
      });
      const message =
        error instanceof Error
          ? error.message
          : "Kindle import could not be started";
      showStartError(message);
      throw new Error(message, { cause: error });
    }
  });
}
