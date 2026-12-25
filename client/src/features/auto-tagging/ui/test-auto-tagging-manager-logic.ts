import { Effect } from "effect";
import { onTestFinished, vi } from "vitest";
import { AutoTaggingManagerLogic } from "./auto-tagging-manager-logic";

type ManagerDeps = ConstructorParameters<typeof AutoTaggingManagerLogic>[0];

export function tag(id: string, extra: Record<string, unknown> = {}) {
  return { id, name: `Tag ${id}`, created_at: 1, updated_at: 1, ...extra };
}

export function rule(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    created_at: 1,
    enabled: true,
    tag_id: "a",
    add_tag_ids: ["a"],
    ai_prompt: null,
    condition_expression: { type: "keyword", text: "memex" },
    ...extra,
  };
}

export function group(...children: unknown[]) {
  return { type: "group", operator: "AND", children } as never;
}

export function preference(modelId: string) {
  return {
    taskKind: "auto_tagging",
    connectionId: null,
    modelId,
    betaEnabled: false,
    updatedAt: "2026-04-10T10:00:00.000Z",
  };
}

/** A rule write as the auto-tagging plugin gives it. */
export const ruleWrite = <A>(
  write: () => Promise<A>,
): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: write, catch: (error) => error });

function fakeBackend(rules: ReturnType<typeof rule>[]) {
  return {
    autoTagging: {
      rules,
      state: { rulesById: {} },
      loadRulesIntoCache: vi.fn(async () => rules),
      createRule: vi.fn(() => ruleWrite(async () => "new-rule")),
      updateRule: vi.fn(() => ruleWrite(async () => undefined)),
      deleteRule: vi.fn(() => ruleWrite(async () => undefined)),
    },
    tags: {
      state: { tagEntities: {} },
      loadAllTagsIntoCache: vi.fn(async () => [
        tag("b"),
        tag("a"),
        tag("hidden", { hidden: true }),
        tag("inbox", { special_type: "inbox" }),
      ]),
    },
    settings: {
      state: {
        aiProviderConnectionsLoadState: "success",
        settings: {
          aiChat: {
            config: { aiProviderConnections: [{ status: "connected" }] },
          },
        },
      },
      refreshDeferredSettings: vi.fn(async () => undefined),
      loadMissingProviderRuntimeModels: vi.fn(async () => undefined),
    },
    pageInteractions: {
      getAutoTaggingBackfillEstimate: vi.fn(async () => ({ eligibleCount: 3 })),
      enqueueAutoTaggingBackfill: vi.fn(async () => undefined),
    },
    aiExecutions: {
      getTaskPreference: vi.fn(async () => preference("openai:old")),
      updateTaskPreference: vi.fn(async () => preference("openai:saved")),
    },
    getCurrentUser: vi.fn(),
    openSupportChat: vi.fn(async () => undefined),
    captureError: vi.fn(),
    showFullScreenOverlay: vi.fn(),
  };
}

export async function setupManager(
  options: {
    inputs?: Record<string, unknown>;
    rules?: ReturnType<typeof rule>[];
  } = {},
) {
  const backend = fakeBackend(options.rules ?? [rule("r1")]);
  const onClose = vi.fn();
  const logic = new AutoTaggingManagerLogic({
    globalLogic: {
      state: {},
      plugins: {
        autoTagging: backend.autoTagging,
        tags: backend.tags,
        settings: backend.settings,
      },
      showFullScreenOverlay: backend.showFullScreenOverlay,
    },
    bgModules: {
      pageInteractions: backend.pageInteractions,
      aiExecutions: backend.aiExecutions,
      auth: { getCurrentUser: backend.getCurrentUser },
      errorHandling: { events: { emitDetached: backend.captureError } },
    },
    browserWindow: {},
    services: {},
    storage: {},
    initialInputs: {
      isOpen: true,
      onClose,
      uiCapabilities: {
        supportChat: { openSupportChat: backend.openSupportChat },
      },
      ...options.inputs,
    },
  } as unknown as ManagerDeps);
  onTestFinished(() => logic.cleanup());
  onTestFinished(logic.plugins.confirmation.mountDialog());
  await logic.initialize();
  return { logic, backend, onClose };
}

/** The contexts of the reported errors, in their order. */
export function reportedContexts(
  backend: ReturnType<typeof fakeBackend>,
): string[] {
  return backend.captureError.mock.calls.map(
    ([event]) => `${event.options.errorClass}: ${event.options.context}`,
  );
}
