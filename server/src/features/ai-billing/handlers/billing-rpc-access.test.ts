/**
 * Backend entry (schema check): credit accounting RPCs cannot be called by
 * users (coverage-plan/backend-only.md, database-rls:
 * private-functions-not-executable).
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";

function craftedCalls(
  target: TestUser,
): { name: string; args: Record<string, unknown> }[] {
  const key = `crafted-${randomUUID()}`;
  const now = Date.now();
  return [
    {
      name: "memex_grant_model_credits",
      args: {
        p_user_id: target.id,
        p_provider: "stripe",
        p_funding_key: key,
        p_amount_micros: 10_000_000,
        p_provider_payment_id: key,
        p_metadata: {},
      },
    },
    {
      name: "memex_apply_billing_webhook_entitlements",
      args: {
        p_provider: "stripe",
        p_event_key: key,
        p_event_type: "checkout.session.completed",
        p_resource_id: key,
        p_user_id: target.id,
        p_product_id: key,
        p_usage_balance_payg_micros_delta: 10_000_000,
        p_set_usage_balance_subscription_micros: null,
        p_status: "active",
        p_lemonsqueezy_id: null,
        p_current_plan_id: null,
        p_updated_at_ms: now,
        p_self_host_preordered_at_ms: null,
      },
    },
    {
      name: "memex_set_model_credit_funding_reversal",
      args: {
        p_provider: "stripe",
        p_funding_key: key,
        p_reversal_key: key,
        p_cumulative_reversed_micros: 0,
        p_reason: "refund",
      },
    },
    {
      name: "memex_grant_v1_customer_free_year",
      args: { p_user_id: target.id, p_now_ms: now },
    },
  ];
}

async function rpc(
  backend: TestBackend,
  name: string,
  args: Record<string, unknown>,
  accessToken?: string,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${backend.stack.restUrl}/rpc/${name}`, {
    method: "POST",
    headers: {
      "x-memex-key": backend.stack.publishableKey,
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  try {
    return { status: response.status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status: response.status, body: text };
  }
}

async function creditState(backend: TestBackend, userId: string) {
  const { rows } = await backend.db.query(
    `select
            (select count(*)::int from public.model_credit_funding_lots where user_id = $1) as lots,
            (select count(*)::int from public.ai_action_authorizations where user_id = $1) as actions,
            (select count(*)::int from public.model_credit_ledger_entries where user_id = $1) as ledger,
            (select available_micros::text from public.model_credit_accounts where user_id = $1) as available`,
    [userId],
  );
  return rows[0];
}

describe("billing RPC access", () => {
  it("a signed-in user cannot run credit accounting RPCs for themself or anyone", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const before = await creditState(backend, user.id);

    for (const call of craftedCalls(user)) {
      const asUser = await rpc(backend, call.name, call.args, user.accessToken);
      expect({ name: call.name, status: asUser.status }).toEqual({
        name: call.name,
        status: 403,
      });
      expect(asUser.body).toMatchObject({ code: "42501" });

      const anonymous = await rpc(backend, call.name, call.args);
      expect({ name: call.name, status: anonymous.status }).toEqual({
        name: call.name,
        status: 401,
      });
    }

    expect(await creditState(backend, user.id)).toEqual(before);
  });

  it("a user reads only their own model-credit balance", async () => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const owner = await backend.createUser();
    const other = await backend.createUser();

    const own = await rpc(
      backend,
      "memex_get_model_credit_balance",
      { p_user_id: other.id },
      other.accessToken,
    );
    expect(own.status).toBe(200);

    const foreign = await rpc(
      backend,
      "memex_get_model_credit_balance",
      { p_user_id: owner.id },
      other.accessToken,
    );
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(foreign.body).toMatchObject({
      message: "Cannot read another user's model-credit balance",
    });
  });
});
