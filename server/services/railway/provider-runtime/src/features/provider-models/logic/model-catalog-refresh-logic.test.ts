import { expect, it } from "vitest";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import capture from "./__fixtures__/shared-catalogs-capture.json" with { type: "json" };
import { ModelCatalogRefreshLogic } from "./model-catalog-refresh-logic";
import { Effect } from "effect";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

const { openRouterModel, aiIqCatalog } = capture;

it("lists an account's models without the shared catalogs, and prices them after the first refresh", async () => {
  const connection = {
    id: "connection-1",
    userId: "user-1",
    provider: "claude",
    status: "connected",
    metadata: {
      modelCatalog: {
        version: 1,
        models: [
          {
            id: "claude-opus-5.5",
            name: "Claude Opus 5.5",
            provider: "claude",
          },
        ],
      },
    },
  } as unknown as AiRuntimeConnection;
  let isFilled = false;
  const logic = new ModelCatalogRefreshLogic({
    storage: {
      aiRuntime: { getConnection: () => Effect.succeed(connection) },
      providerModelCatalog: {
        listPriceRows: () =>
          Effect.succeed(
            isFilled
              ? [
                  {
                    id: openRouterModel.id,
                    input_price_per_million:
                      Number(openRouterModel.pricing.prompt) * 1_000_000,
                    output_price_per_million:
                      Number(openRouterModel.pricing.completion) * 1_000_000,
                    context_window_tokens: openRouterModel.context_length,
                    release_date_unix_seconds: openRouterModel.created,
                    input_modalities:
                      openRouterModel.architecture.input_modalities,
                    output_modalities:
                      openRouterModel.architecture.output_modalities,
                    is_available: true,
                    reasoning: openRouterModel.reasoning,
                    supported_parameters: openRouterModel.supported_parameters,
                    expiration_date: openRouterModel.expiration_date,
                  },
                ]
              : [],
          ),
        readCapabilities: () => Effect.succeed(isFilled ? aiIqCatalog : null),
      },
    } as unknown as ConstructorParameters<
      typeof ModelCatalogRefreshLogic
    >[0]["storage"],
    discover: () => Effect.die(new Error("The cached list is enough")),
  });
  const list = () =>
    runRuntimeEffect(
      logic.list({ userId: "user-1", connectionId: "connection-1" }),
    );

  const [unpriced] = await list();
  expect(unpriced).toMatchObject({ id: "claude-opus-5.5" });
  expect(unpriced?.metadata).not.toHaveProperty("priceScore");
  expect(unpriced?.metadata).not.toHaveProperty("aiIq");

  isFilled = true;
  const [priced] = await list();
  expect(priced?.metadata).toMatchObject({
    priceCatalogModelId: "anthropic/claude-opus-5.5",
    inputPricePerMillion: 4,
    outputPricePerMillion: 20,
    aiIq: { modelId: "opus-5.5", providerTier: -1 },
  });
});
