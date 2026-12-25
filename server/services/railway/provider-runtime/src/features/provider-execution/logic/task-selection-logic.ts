import { Effect, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  AiExecutionRequest,
  AiRuntimeTaskSelection,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeExecutionSpeed,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import {
  type AiRuntimeProvider,
  createProviderRuntimeModelSelectionValue,
  parseProviderRuntimeModelSelectionValue,
  AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
} from "@app/common/features/ai-runtime/types";
import type {
  AiRuntimeStorageInterface,
  AiRuntimeTaskSelectionContext,
} from "../../provider-state/types";
import { resolveModelThinkingLevel } from "../utils/model-thinking-level";
import {
  defaultBackgroundModel,
  equivalentBackgroundModel,
  modelCapability,
} from "@app/common/features/core/utils/ai/ai-model-capability-policy";
import { AGENT_CHAT_DEFAULT_MODEL_ID } from "@app/common/features/ai-chat/types";
import { resolveCatalogModel } from "@app/common/features/core/utils/ai/ai-runtime-model-catalog";

import { AiConnectionUnavailableError } from "../utils/ai-connection-unavailable-error";
interface TaskSelectionParams {
  userId: string;
  taskKind: AiExecutionRequest["taskKind"];
  requestedConnectionId?: string;
  requestedModel?: string;
  requestedThinkingLevel?: string;
  requestedSpeed?: AiRuntimeExecutionSpeed;
  persistPreference?: boolean;
  /** Wait a short time for the first fill of the shared OpenRouter list. */
  waitForFirstFill?: boolean;
}

interface ExecutionSelection {
  selection: AiRuntimeTaskSelection;
  thinkingLevel?: string;
  speed: AiRuntimeExecutionSpeed;
  /** The provider's own fast service tier, when the fast speed was requested. */
  fastServiceTier?: string;
}

interface TaskSelectionLogicDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    "getTaskSelectionContext" | "putTaskPreference"
  >;
  listConnectionModels: (params: {
    userId: string;
    connectionId: string;
    connection?: AiRuntimeConnection;
    /** Required for OpenRouter, whose shared catalog is never listed in full. */
    modelIds?: string[];
  }) => Effect.Effect<AiRuntimeModel[], unknown>;
  /** The cached models of a connection that is not connected right now. */
  listCachedConnectionModels: (
    connection: AiRuntimeConnection,
  ) => Effect.Effect<AiRuntimeModel[], unknown>;
  /** Repeats a read while the shared OpenRouter list has never been filled. */
  readAfterFirstFill: (
    read: Effect.Effect<string | undefined, unknown>,
  ) => Effect.Effect<string | undefined, unknown>;
}

/** Resolves every task's provider/model choice through the user's linked accounts. */
export class TaskSelectionLogic extends Logic<
  TaskSelectionLogicDeps,
  Record<string, never>
> {
  constructor(deps: TaskSelectionLogicDeps) {
    super({ deps, initialState: {} });
  }

  resolve(
    params: TaskSelectionParams,
  ): Effect.Effect<AiRuntimeTaskSelection, unknown> {
    return this.deps.storage
      .getTaskSelectionContext(params)
      .pipe(Effect.flatMap((context) => this.resolveLoaded(params, context)));
  }

  private listModels(params: {
    userId: string;
    connection: AiRuntimeConnection;
    modelIds?: string[];
  }): Effect.Effect<AiRuntimeModel[], unknown> {
    return this.deps.listConnectionModels({
      ...params,
      connectionId: params.connection.id,
    });
  }

  resolveForExecution(
    params: TaskSelectionParams,
  ): Effect.Effect<ExecutionSelection, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { userId } = params;
      const selection = yield* this.resolve({
        ...params,
        waitForFirstFill: true,
      });
      const requestedThinkingLevel =
        params.requestedThinkingLevel ??
        (params.taskKind === "content_summary" ? "none" : undefined);
      const fast = params.requestedSpeed === "fast";
      let model: AiRuntimeModel | undefined;
      if (
        fast ||
        (requestedThinkingLevel && requestedThinkingLevel !== "auto")
      ) {
        const models = yield* this.listModels({
          userId,
          connection: selection.connection,
          modelIds: selection.modelId ? [selection.modelId] : undefined,
        });
        model =
          selection.modelId &&
          selection.modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
            ? models.find((candidate) => candidate.id === selection.modelId)
            : (models.find(
                (candidate) =>
                  candidate.isDefault && !candidate.usesProviderAccountDefault,
              ) ?? models.find((candidate) => candidate.isDefault));
      }
      const thinkingLevel =
        requestedThinkingLevel && requestedThinkingLevel !== "auto"
          ? resolveModelThinkingLevel(model, requestedThinkingLevel)
          : undefined;
      let fastServiceTier: string | undefined;
      if (fast) {
        if (model?.metadata?.supportsFastMode !== true)
          return yield* Effect.fail(
            new Error(
              "The selected model does not offer fast mode on this account. Choose standard speed or a model that supports fast mode.",
            ),
          );
        fastServiceTier = model.metadata.fastServiceTier;
      }
      return {
        selection,
        thinkingLevel,
        speed: fast ? "fast" : "standard",
        fastServiceTier,
      };
    });
  }

  private resolveLoaded(
    params: TaskSelectionParams,
    context: AiRuntimeTaskSelectionContext,
  ): Effect.Effect<AiRuntimeTaskSelection, unknown> {
    return Effect.gen({ self: this }, function* () {
      const backgroundTask =
        params.taskKind === "content_summary" ||
        params.taskKind === "auto_tagging";
      const { userId } = params;
      const { connections } = context;
      const taskPreference = context.preferences.find(
        (preference) => preference.taskKind === params.taskKind,
      );
      const chatPreference =
        params.taskKind === "chat"
          ? undefined
          : context.preferences.find(
              (preference) => preference.taskKind === "chat",
            );
      const suitsTask = (connection: AiRuntimeConnection) =>
        (params.taskKind !== "auto_tagging" ||
          connection.authMode === "subscription") &&
        // OpenRouter models carry no AI IQ classification, which
        // automatic background model selection requires.
        !(backgroundTask && connection.provider === "openrouter");
      // Storage lists connections newest first, without revoked ones.
      const findUnavailableConnection = (provider?: AiRuntimeProvider) =>
        connections.find(
          (connection) =>
            (connection.status === "reauthentication_required" ||
              connection.status === "invalid") &&
            (!provider || connection.provider === provider) &&
            suitsTask(connection),
        );
      const connected = connections
        .filter(
          (connection) =>
            connection.status === "connected" && suitsTask(connection),
        )
        .sort(
          (left, right) =>
            Number(right.authMode === "subscription") -
              Number(left.authMode === "subscription") ||
            (right.validatedAt ?? right.updatedAt).localeCompare(
              left.validatedAt ?? left.updatedAt,
            ),
        );
      if (connected.length === 0) {
        const message =
          params.taskKind === "auto_tagging"
            ? "Connect an AI provider subscription before using auto-tagging."
            : "Connect an AI provider subscription or API key before using this feature";
        const unavailable = findUnavailableConnection();
        if (unavailable) {
          return yield* Effect.fail(
            new AiConnectionUnavailableError(
              message,
              unavailable.provider,
              unavailable.id,
            ),
          );
        }
        return yield* Effect.fail(new Error(message));
      }

      const getLegacyConnection = (connectionId?: string | null) => {
        if (!connectionId) return Effect.succeed(null);
        const connection =
          connections.find((candidate) => candidate.id === connectionId) ??
          context.legacyConnections.find(
            (candidate) => candidate.id === connectionId,
          );
        return connection
          ? Effect.succeed(connection)
          : Effect.fail(new Error("Runtime account is unavailable"));
      };
      const taskLegacyConnection = yield* getLegacyConnection(
        taskPreference?.connectionId,
      );
      const chatLegacyConnection = yield* getLegacyConnection(
        chatPreference?.connectionId,
      );
      const normalizePreferenceModel = (
        modelId: string | null | undefined,
        legacyProvider?: (typeof connections)[number]["provider"],
      ): Effect.Effect<string | null, unknown> =>
        Effect.gen(function* () {
          const parsed = modelId
            ? parseProviderRuntimeModelSelectionValue(modelId)
            : null;
          if (parsed?.provider) return modelId ?? null;
          const provider =
            legacyProvider ??
            (yield* getLegacyConnection(parsed?.connectionId))?.provider;
          if (provider) {
            return createProviderRuntimeModelSelectionValue(
              provider,
              parsed?.modelId ??
                modelId ??
                AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
            );
          }
          return modelId ?? null;
        });
      const savedTaskModel = yield* normalizePreferenceModel(
        taskPreference?.modelId,
        taskLegacyConnection?.provider,
      );
      const savedChatModel = yield* normalizePreferenceModel(
        chatPreference?.modelId,
        chatLegacyConnection?.provider,
      );
      const savedTaskChoice = savedTaskModel
        ? parseProviderRuntimeModelSelectionValue(savedTaskModel)
        : null;
      const savedChatChoice = savedChatModel
        ? parseProviderRuntimeModelSelectionValue(savedChatModel)
        : null;
      const modelChoice =
        params.requestedModel?.trim() ||
        savedTaskModel ||
        (backgroundTask ? null : savedChatModel) ||
        null;
      const parsedChoice = modelChoice
        ? parseProviderRuntimeModelSelectionValue(modelChoice)
        : null;
      if (modelChoice?.startsWith("provider-runtime:") && !parsedChoice) {
        return yield* Effect.fail(
          new Error("Invalid provider model selection"),
        );
      }
      const modelId = parsedChoice?.modelId ?? modelChoice;
      const legacyConnection = yield* getLegacyConnection(
        parsedChoice?.connectionId ??
          params.requestedConnectionId?.trim() ??
          taskPreference?.connectionId ??
          chatPreference?.connectionId,
      );
      const provider =
        parsedChoice?.provider ??
        legacyConnection?.provider ??
        (parsedChoice?.connectionId
          ? null
          : (savedTaskChoice?.provider ?? savedChatChoice?.provider));
      const eligible = provider
        ? connected.filter((connection) => connection.provider === provider)
        : connected;
      const persistPreference =
        params.persistPreference &&
        (taskPreference?.connectionId ||
          taskPreference?.betaEnabled !== true ||
          savedTaskModel !== (taskPreference?.modelId ?? null))
          ? Effect.uninterruptible(
              this.deps.storage.putTaskPreference({
                userId,
                taskKind: params.taskKind,
                connectionId: null,
                modelId: savedTaskModel,
                betaEnabled: true,
              }),
            )
          : Effect.void;
      if (provider && eligible.length === 0) {
        const unavailableMessage =
          "Connect an account for the selected AI model before using this feature";
        const unavailable =
          connections.find(
            (candidate) =>
              candidate.id === legacyConnection?.id &&
              candidate.status !== "connected",
          ) ?? findUnavailableConnection(provider);
        if (!backgroundTask) {
          return yield* Effect.fail(
            new AiConnectionUnavailableError(
              unavailableMessage,
              provider,
              unavailable?.id,
            ),
          );
        }
        // Background work runs on the closest AI IQ tier of another
        // connected provider until the chosen provider is reconnected;
        // the saved choice stays as it is.
        const savedCapability =
          modelId &&
          modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
          unavailable
            ? modelCapability(
                resolveCatalogModel(
                  yield* this.deps.listCachedConnectionModels(unavailable),
                  modelId,
                ),
              )
            : undefined;
        let listFailure: unknown;
        for (const candidate of connected) {
          const listed = yield* Effect.result(
            this.listModels({ userId, connection: candidate }),
          );
          if (Result.isFailure(listed)) {
            // The models of another account can still serve this task.
            listFailure ??= listed.failure;
            continue;
          }
          const fallback = equivalentBackgroundModel(
            listed.success,
            savedCapability ? Number(savedCapability.providerTier) : undefined,
          );
          if (!fallback) continue;
          // oxlint-disable-next-line no-console -- Structured model selection telemetry.
          console.info("Background task uses a fallback model", {
            taskKind: params.taskKind,
            unavailableProvider: provider,
            unavailableModel: modelId,
            fallbackProvider: candidate.provider,
            fallbackModel: fallback.id,
          });
          yield* persistPreference;
          return { connection: candidate, modelId: fallback.id };
        }
        if (listFailure) return yield* Effect.fail(listFailure);
        return yield* Effect.fail(
          new AiConnectionUnavailableError(
            unavailableMessage,
            provider,
            unavailable?.id,
          ),
        );
      }

      let connection = eligible[0];
      if (
        modelId &&
        modelId !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
        (eligible.length > 1 || !provider)
      ) {
        let found = false;
        let listFailure: unknown;
        for (const candidate of eligible) {
          const listed = yield* Effect.result(
            this.listModels({
              userId,
              connection: candidate,
              modelIds: [modelId],
            }),
          );
          if (Result.isFailure(listed)) {
            // Another connected account may still provide this model.
            listFailure ??= listed.failure;
          } else if (resolveCatalogModel(listed.success, modelId)) {
            connection = candidate;
            found = true;
            break;
          }
        }
        if (!found) {
          // An account whose list is not known yet can offer the model.
          return yield* Effect.fail(
            listFailure ??
              new Error(
                "The selected AI model is not available through a connected account",
              ),
          );
        }
      }
      let selectedModelId = modelId;
      if (
        connection.provider === "openrouter" &&
        (!selectedModelId ||
          selectedModelId === AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID)
      ) {
        // OpenRouter has no account default model; Codex needs a slug.
        const readDefault = this.listModels({
          userId,
          connection,
          modelIds: [AGENT_CHAT_DEFAULT_MODEL_ID],
        }).pipe(
          Effect.map((models) => models.find((model) => model.isDefault)?.id),
        );
        selectedModelId =
          (yield* readDefault) ??
          (params.waitForFirstFill
            ? yield* this.deps.readAfterFirstFill(readDefault)
            : undefined) ??
          null;
        if (!selectedModelId)
          return yield* Effect.fail(
            new Error(
              "The default OpenRouter model is not in the shared model catalog. Choose an OpenRouter model.",
            ),
          );
      }
      if (backgroundTask) {
        const models = yield* this.listModels({ userId, connection });
        if (
          connection.provider === "grok" ||
          !modelId ||
          modelId === AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID
        ) {
          const automatic = defaultBackgroundModel(models);
          if (!automatic)
            return yield* Effect.fail(
              new Error(
                "The model catalog has no eligible AI IQ classified background model. Choose a model for this task, or connect the account again.",
              ),
            );
          selectedModelId = automatic.id;
        } else {
          const model = models.find(
            (candidate) => candidate.id === selectedModelId,
          );
          const capability = modelCapability(model);
          // The provider no longer offers the saved model: run on its
          // automatic background default instead.
          const replacement = model
            ? undefined
            : defaultBackgroundModel(models);
          if (replacement) selectedModelId = replacement.id;
          else if (!capability)
            return yield* Effect.fail(
              new Error(
                "The selected background model has no AI IQ classification. Choose a classified model or use the automatic default.",
              ),
            );
          else if (capability.providerTier === 0)
            return yield* Effect.fail(
              new Error(
                "Flagship models cannot be used for auto-tagging or indexing summaries. Choose a lower-tier model or use the automatic default.",
              ),
            );
        }
      }
      yield* persistPreference;
      return {
        connection,
        modelId: selectedModelId,
      };
    });
  }
}
