import { Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  explainFailure,
  reportActionFailure,
  request,
  showConnectionError,
  showToSameAccount,
  type SettingsOperationContext,
} from "./settings-operation-context";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
  AiRuntimeProvider,
} from "@app/common/features/ai-runtime/types";
import type { AiRuntimeTaskKind } from "@app/common/features/ai-runtime/services/types";
import { parseProviderRuntimeModelSelectionValue } from "@app/common/features/ai-runtime/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import {
  getCurrentRouteSettings,
  updateSettingConfigEffect,
  loadSettingsForSettingsRoute,
  runAtomicSettingsMutation,
} from "./settings-route-operations";

const TASK_KINDS: AiRuntimeTaskKind[] = [
  "chat",
  "auto_tagging",
  "content_summary",
];

export function refreshAiRuntimeSettings(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "runSettingsEffect"
  >,
): Promise<void> {
  return ctx.runSettingsEffect("aiRuntime", () =>
    showToSameAccount(
      ctx,
      Effect.forEach(
        TASK_KINDS,
        (taskKind) =>
          request(() =>
            ctx.deps.bgModules.aiExecutions.getTaskPreference(taskKind),
          ),
        { concurrency: "unbounded" },
      ).pipe(explainFailure("Your model choices could not be loaded.")),
      (preferences) =>
        ctx.setState({
          aiRuntimePreferences: Object.fromEntries(
            TASK_KINDS.map((taskKind, index) => [
              taskKind,
              preferences[index] ?? null,
            ]),
          ),
        }),
    ),
  );
}

type ModelRefreshContext = Pick<
  SettingsOperationContext,
  "deps" | "getSignal" | "getState" | "setState" | "runSettingsEffect"
>;

interface RefreshedModels {
  connection: AiRuntimeConnection;
  models: AiRuntimeModel[];
}

const toError = (error: unknown) => error;

const CONNECTED_BUT_NOT_LOADED =
  "Your account is connected, but Memex could not load its settings. Reload this page.";
const MODEL_REFRESH_FAILED = "settings-ai-runtime-models-refresh-failed";

/** Closing the page stops the reads. A started save of the lists finishes. */
export function refreshAiRuntimeModels(
  ctx: ModelRefreshContext,
  options: {
    onlyMissing?: boolean;
  } = {},
): Promise<void> {
  return ctx.runSettingsEffect("aiRuntime", () => refreshModels(ctx, options));
}

function refreshModels(
  ctx: ModelRefreshContext,
  options: { onlyMissing?: boolean },
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    return Effect.gen(function* () {
      const results = yield* readConnectionModels(ctx, options);
      const isSameAccount = globalLogic.state.user?.id === userId;
      const refreshed = results.flatMap((result) =>
        Result.isSuccess(result) ? [result.success] : [],
      );
      const [failed] = results.flatMap((result) =>
        Result.isFailure(result) ? [result.failure] : [],
      );
      if (isSameAccount && refreshed.length > 0) {
        yield* Effect.tryPromise({
          try: () =>
            ctx.runSettingsEffect("settingsMutation", () =>
              saveRefreshedModels(ctx, refreshed),
            ),
          catch: toError,
        });
      }
      if (failed !== undefined) {
        if (isSameAccount) {
          ctx.setState({ aiRuntimeError: "Some models could not be loaded." });
        }
        if (!isSameAccount || refreshed.length === 0)
          yield* Effect.fail(failed);
      }
    }).pipe(
      reportActionFailure(ctx, { context: MODEL_REFRESH_FAILED, userId }),
      explainFailure("The models could not be loaded."),
    );
  });
}

/** One result for each connection, so one failure keeps the other lists. */
function readConnectionModels(
  ctx: ModelRefreshContext,
  { onlyMissing }: { onlyMissing?: boolean },
) {
  const { aiExecutions } = ctx.deps.bgModules;
  return Effect.gen(function* () {
    const connections = yield* Effect.tryPromise({
      try: () => aiExecutions.listConnections(),
      catch: toError,
    });
    const connectionsToRefresh = yield* Effect.try({
      try: () => {
        const cached =
          getCurrentRouteSettings(ctx).aiChat.config.providerRuntime
            .connections;
        return connections.filter(
          ({ id, provider, status }) =>
            status === "connected" &&
            provider !== "openrouter" &&
            (!onlyMissing || (cached[id]?.availableModels.length ?? 0) === 0),
        );
      },
      catch: toError,
    });
    return yield* Effect.forEach(
      connectionsToRefresh,
      (connection) =>
        Effect.tryPromise({
          // Missing lists load the server's cached list;
          // the Refresh button rediscovers them.
          try: () =>
            onlyMissing
              ? aiExecutions.listConnectionModels(connection.id)
              : aiExecutions.refreshConnectionModels(connection.id),
          catch: toError,
        }).pipe(
          Effect.flatMap((models) =>
            Effect.try({
              try: (): RefreshedModels => ({
                connection,
                models: models.toSorted((left, right) =>
                  left.name.localeCompare(right.name),
                ),
              }),
              catch: toError,
            }),
          ),
          Effect.result,
        ),
      { concurrency: "unbounded" },
    );
  });
}

function saveRefreshedModels(
  ctx: ModelRefreshContext,
  refreshed: RefreshedModels[],
) {
  const signal = ctx.getSignal();
  return Effect.gen(function* () {
    const activeConnections = yield* Effect.tryPromise({
      try: () => ctx.deps.bgModules.aiExecutions.listConnections(),
      catch: toError,
    });
    const current = refreshed.filter(({ connection }) =>
      isUnchangedConnection(connection, activeConnections),
    );
    if (current.length === 0) return;
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const saved = yield* Effect.result(
          updateSettingConfigEffect(
            ctx,
            SETTINGS_CONFIG.aiChat.id,
            (settings) => ({
              providerRuntime: withRefreshedModels(settings, current),
            }),
          ),
        );
        if (Result.isSuccess(saved)) return;
        // The caller reports a failure while the page is open.
        if (signal.aborted) {
          yield* Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.errorHandling.events.emit({
                type: "captureError",
                error: saved.failure,
                options: {
                  context: MODEL_REFRESH_FAILED,
                  errorClass: "yellow",
                },
              }),
            catch: toError,
          });
        }
        yield* Effect.fail(saved.failure);
      }),
    );
  });
}

function isUnchangedConnection(
  connection: AiRuntimeConnection,
  activeConnections: AiRuntimeConnection[],
): boolean {
  const active = activeConnections.find((item) => item.id === connection.id);
  return (
    active?.status === "connected" &&
    active.provider === connection.provider &&
    active.authMode === connection.authMode &&
    active.credential?.id === connection.credential?.id
  );
}

function withRefreshedModels(
  { aiChat }: UserSettings,
  refreshed: RefreshedModels[],
) {
  const { providerRuntime } = aiChat.config;
  const connections = { ...providerRuntime.connections };
  const modelsUpdatedAt = Date.now();
  for (const { connection, models } of refreshed) {
    connections[connection.id] = {
      provider: connection.provider,
      selectedModelId: connections[connection.id]?.selectedModelId ?? null,
      availableModels: models,
      modelsUpdatedAt,
    };
  }
  return { ...providerRuntime, connections };
}

export function openAiProviderConnection(
  ctx: Pick<SettingsOperationContext, "setState">,
  defaultProvider?: AiRuntimeProvider,
  mode: "connection-required" | "connection-failed" = "connection-required",
): void {
  ctx.setState({
    aiProviderConnectionDialog: {
      defaultProvider,
      mode,
    },
  });
}

export function closeAiProviderConnection(
  ctx: Pick<SettingsOperationContext, "setState">,
): void {
  ctx.setState({
    aiProviderConnectionDialog: null,
  });
}

/** The account is connected, so the page shows a failed read, not the dialog. */
export function onAiProviderConnected(ctx: ModelRefreshContext): Promise<void> {
  const userId = ctx.deps.globalLogic.state.user?.id;
  return ctx.runSettingsEffect("aiProviderConnected", () =>
    showToSameAccount(
      ctx,
      Effect.gen(function* () {
        const reads = yield* Effect.gen(function* () {
          yield* request(() =>
            ctx.deps.bgModules.settings.refreshSettings({ afterPending: true }),
          );
          yield* request(() => loadSettingsForSettingsRoute(ctx));
          yield* request(() => refreshAiRuntimeSettings(ctx));
        }).pipe(
          reportActionFailure(ctx, {
            context: "settings-ai-provider-connected-refresh-failed",
            userId,
          }),
          Effect.result,
        );
        if (Result.isFailure(reads)) return CONNECTED_BUT_NOT_LOADED;
        // The model choices show this failure. The provider is connected.
        yield* Effect.ignore(
          request(() => refreshAiRuntimeModels(ctx, { onlyMissing: true })),
        );
        return null;
      }),
      (loadError) => {
        ctx.setState({
          aiConnectionErrors: {},
          ...(loadError && { aiRuntimeError: loadError }),
        });
        closeAiProviderConnection(ctx);
      },
    ),
  );
}

/** The row of the account shows and the error system gets a failed removal. */
export function removeAiRuntimeConnection(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsEffect" | "runSettingsWrite"
  >,
  connectionId: string,
): Promise<void> {
  const { bgModules, globalLogic } = ctx.deps;
  const userId = globalLogic.state.user?.id;
  return ctx
    .runSettingsWrite("removeAiRuntimeConnection", () =>
      Effect.gen(function* () {
        showConnectionError(ctx, connectionId, null);
        yield* request(() =>
          bgModules.aiExecutions.deleteConnection(connectionId),
        ).pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              if (globalLogic.state.user?.id !== userId) return;
              showConnectionError(
                ctx,
                connectionId,
                "Could not remove this account. Try again.",
              );
            }),
          ),
        );
        // The next account loads its own preferences. The model choices show
        // a failure of this read.
        if (globalLogic.state.user?.id !== userId) return;
        yield* request(() => refreshAiRuntimeSettings(ctx));
      }).pipe(
        reportActionFailure(ctx, {
          context: "settings-ai-runtime-connection-removal-failed",
          userId,
        }),
        Effect.asVoid,
      ),
    )
    .catch(() => {
      // The write shows and reports its own failure.
    });
}

type ConnectionValidationContext = Pick<
  SettingsOperationContext,
  "deps" | "getSignal" | "getState" | "setState" | "runSettingsEffect"
>;

/** The server stores the result, so a started validation finishes. */
export async function validateAiRuntimeConnection(
  ctx: ConnectionValidationContext,
  connectionId: string,
): Promise<void> {
  if (ctx.getState().aiRuntimeValidatingConnections[connectionId]) return;
  const connection =
    ctx.deps.globalLogic.plugins.settings.state.settings?.aiChat.config.aiProviderConnections.find(
      (entry) => entry.id === connectionId,
    );
  ctx.setState({ aiRuntimeError: null });
  showConnectionError(ctx, connectionId, null);
  if (
    connection?.authMode === "subscription" &&
    connection.status === "reauthentication_required" &&
    connection.provider !== "openrouter"
  ) {
    showValidating(ctx, connectionId, false);
    openAiProviderConnection(ctx, connection.provider, "connection-failed");
    return;
  }
  showValidating(ctx, connectionId, true);
  await runBoundaryEffect(validateConnection(ctx, connectionId));
}

function showValidating(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  connectionId: string,
  isValidating: boolean,
): void {
  ctx.setState({
    aiRuntimeValidatingConnections: {
      ...ctx.getState().aiRuntimeValidatingConnections,
      [connectionId]: isValidating,
    },
  });
}

function validateConnection(
  ctx: ConnectionValidationContext,
  connectionId: string,
): Effect.Effect<void> {
  const { aiExecutions } = ctx.deps.bgModules;
  const { globalLogic } = ctx.deps;
  return Effect.suspend(() => {
    const userId = globalLogic.state.user?.id;
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    return Effect.gen(function* () {
      const validated = yield* Effect.result(
        request(() => aiExecutions.validateConnection(connectionId)),
      );
      // The next account loads its own preferences and models.
      const refreshed = isSameAccount()
        ? yield* Effect.result(request(() => refreshAiRuntimeSettings(ctx)))
        : Result.succeed(undefined);
      if (Result.isFailure(validated) && isSameAccount()) {
        showConnectionError(
          ctx,
          connectionId,
          "Could not check this account. Try again.",
        );
      }
      yield* Effect.fromResult(validated);
      yield* Effect.fromResult(refreshed);
      if (!isSameAccount()) return;
      // The refresh reports and shows its own failure.
      yield* Effect.ignore(
        request(() => refreshAiRuntimeModels(ctx, { onlyMissing: true })),
      );
    }).pipe(
      reportActionFailure(ctx, {
        context: "settings-ai-runtime-validation-failed",
        userId,
      }),
      // The row of the account or the model choices show the failure.
      Effect.ignore,
      Effect.ensuring(
        Effect.sync(() => showValidating(ctx, connectionId, false)),
      ),
    );
  });
}

export function updateAiRuntimeTaskPreference(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsWrite"
  >,
  params: {
    taskKind: AiRuntimeTaskKind;
    connectionId: string | null;
    modelId: string | null;
  },
): Promise<void> {
  const { taskKind, connectionId, modelId } = params;
  return ctx.runSettingsWrite("updateAiRuntimeTaskPreference", () =>
    showToSameAccount(
      ctx,
      request(() =>
        ctx.deps.bgModules.aiExecutions.updateTaskPreference(taskKind, {
          connectionId,
          modelId,
          betaEnabled:
            ctx.getState().aiRuntimePreferences[taskKind]?.betaEnabled ?? true,
        }),
      ),
      (preference) =>
        ctx.setState({
          aiRuntimePreferences: {
            ...ctx.getState().aiRuntimePreferences,
            [taskKind]: preference,
          },
        }),
    ),
  );
}

/** Selects a model when the value parses as a provider runtime model selection. */
export function selectAiRuntimeTaskModel(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsWrite"
  >,
  taskKind: AiRuntimeTaskKind,
  value: string | number | null,
): void {
  if (value === null) {
    return;
  }
  if (!parseProviderRuntimeModelSelectionValue(String(value))) {
    return;
  }
  void updateAiRuntimeTaskPreference(ctx, {
    taskKind,
    connectionId: null,
    modelId: String(value),
  });
}

export function selectAskButtonProvider(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsWrite"
  >,
  value: string | number | null,
): void {
  if (value !== null) {
    void setAskButtonProvider(ctx, String(value));
  }
}

export async function setAskButtonProvider(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "runSettingsWrite"
  >,
  provider: string,
): Promise<void> {
  if (
    provider !== "" &&
    provider !== "codex" &&
    provider !== "claude" &&
    provider !== "grok" &&
    provider !== "openrouter"
  )
    return;
  // The notice of a failed save shows this failure.
  await runAtomicSettingsMutation(ctx, () =>
    updateSettingConfigEffect(ctx, SETTINGS_CONFIG.aiChat.id, ({ aiChat }) => ({
      externalAgentLaunchPreference: provider
        ? {
            provider,
            destination:
              aiChat.config.externalAgentLaunchPreference?.destination ?? "web",
          }
        : null,
    })),
  ).catch(() => undefined);
}
