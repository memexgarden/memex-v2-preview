import { expect, it } from "vitest";
import {
  AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  createProviderRuntimeModelSelectionValue,
} from "@app/common/features/ai-runtime/types";
import { TaskSelectionLogic } from "./task-selection-logic";

type Deps = ConstructorParameters<typeof TaskSelectionLogic>[0];

const ACCOUNT_DEFAULT = {
  id: AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  name: "Claude account default",
  provider: "claude",
  isDefault: true,
  usesProviderAccountDefault: true,
  metadata: { priceScore: 1 },
};
const model = (id: string, priceScore?: number) => ({
  id,
  name: id,
  provider: "claude",
  metadata: priceScore === undefined ? {} : { priceScore },
});

async function resolveTaggingModel(params: {
  models: object[];
  savedModelId?: string;
}): Promise<string | null> {
  const logic = new TaskSelectionLogic({
    storage: {
      getTaskSelectionContext: async () => ({
        connections: [
          {
            id: "connection-1",
            userId: "user-1",
            provider: "claude",
            status: "connected",
            authMode: "subscription",
            updatedAt: "2026-12-23T00:00:00Z",
          },
        ],
        legacyConnections: [],
        preferences: params.savedModelId
          ? [
              {
                taskKind: "auto_tagging",
                connectionId: null,
                modelId: createProviderRuntimeModelSelectionValue(
                  "claude",
                  params.savedModelId,
                ),
              },
            ]
          : [],
      }),
    },
    listConnectionModels: async () => params.models,
  } as unknown as Deps);
  const { modelId } = await logic.resolve({
    userId: "user-1",
    taskKind: "auto_tagging",
  });
  return modelId;
}

const PRICED = [ACCOUNT_DEFAULT, model("opus", 24), model("haiku", 6)];

it.each([
  ["the cheapest model when none is chosen", PRICED, undefined, "haiku"],
  [
    "the cheapest model when the account default is chosen",
    PRICED,
    AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
    "haiku",
  ],
  ["the chosen model, whatever its price", PRICED, "opus", "opus"],
  ["the cheapest model when the chosen one is gone", PRICED, "gone", "haiku"],
  [
    "the account default without OpenRouter prices",
    [ACCOUNT_DEFAULT, model("opus"), model("haiku")],
    undefined,
    AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID,
  ],
])("tags with %s", async (_case, models, savedModelId, expected) => {
  expect(await resolveTaggingModel({ models, savedModelId })).toBe(expected);
});
