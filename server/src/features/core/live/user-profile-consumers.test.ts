import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { ensureMcpApiKeyEffect } from "../../agent-actions/utils/ensure-mcp-api-key";
import { EntitlementsStorage } from "../../entitlements/storage/entitlements-storage";
import { UsersLogic } from "../../users/logic/users-logic";
import { createTestBackend } from "../tests/api";
import { createHighPriorityTestServices } from "../tests/test-services";
import { createCheckoutWorkflow } from "./checkout-workflow";

it("keeps checkout and API key creation on their own accounts", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const buyer = await backend.createUser();
  const owner = await backend.createUser();
  const db = backend.serviceClient;
  const user = new UsersStorage({ storage: db });
  const users = new UsersLogic({ storage: { user } });
  const services = createHighPriorityTestServices({
    stripe: {
      createCheckout: async ({ userId, email }) => {
        expect(userId).toBe(buyer.id);
        expect(email).toBe(buyer.email);
        return { checkoutUrl: backend.stack.baseUrl };
      },
    },
  });
  const workflow = createCheckoutWorkflow({
    storage: {
      entitlements: new EntitlementsStorage({
        db,
        logger: new MemoryLoggerService(),
      }),
    },
    services,
    users,
    catalog: { isProductionApp: false, stripePriceIds: {} },
    webAppOrigin: backend.stack.baseUrl,
  });

  const [checkout, key] = await Promise.all([
    Effect.runPromise(
      workflow.checkout({
        userId: buyer.id,
        payload: { planId: "credit-pack-1000" },
        isSignedInSession: true,
      }),
    ),
    Effect.runPromise(ensureMcpApiKeyEffect(owner.id, users)),
  ]);
  expect(checkout).toMatchObject({
    status: "payment_link",
    checkoutUrl: backend.stack.baseUrl,
  });
  const { rows } = await backend.db.query(
    "select id from public.user_profiles where settings->'mcpServer'->'config'->>'apiKey' = $1",
    [key],
  );
  expect(rows).toEqual([{ id: owner.id }]);
  expect(
    (await users.getUser(owner.id))?.settings?.mcpServer.config.apiKey,
  ).toBe("");
});
