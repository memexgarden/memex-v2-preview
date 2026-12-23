import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import type {
  ModelCreditActivity,
  AiActionAuthorizationStatus,
} from "@app/common/features/entitlements/types";
import type {
  BillingWebhookProvider,
  ModelCreditBalanceRpcRow,
  ModelCreditFundingRpcRow,
  ModelCreditReversalRpcRow,
} from "./types";

type RpcResponse<Row> = Promise<{ data: Row[] | null; error: unknown }>;

type PostgresErrorLike = { code?: string };

export class EntitlementsStorage {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      logger: LoggerServiceInterface;
    },
  ) {}

  grantV1CustomerFreeYear(params: {
    userId: string;
    now: number;
  }): Effect.Effect<
    | { applied: true; expiresAt: number }
    | { applied: false; expiresAt: number | null },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const result = yield* this.writeRpc<{
        applied: boolean;
        expires_at_ms: number | null;
      }>({
        name: "memex_grant_v1_customer_free_year",
        args: { p_user_id: params.userId, p_now_ms: params.now },
        missingRowMessage: "V1 customer free-year grant returned no result",
      });
      if (!result.applied) {
        return { applied: false, expiresAt: result.expires_at_ms };
      }
      if (result.expires_at_ms == null) {
        return yield* Effect.fail(
          new Error("Applied V1 customer grant has no expiration"),
        );
      }
      return { applied: true, expiresAt: result.expires_at_ms };
    });
  }

  applyBillingWebhookEntitlements(params: {
    provider?: BillingWebhookProvider;
    eventKey: string;
    eventType: string;
    resourceId: string;
    userId: string;
    productId: string | null;
    usageBalancePaygMicrosDelta?: number;
    setUsageBalanceSubscriptionMicros?: number | null;
    status?: string | null;
    subscriptionId?: string | null;
    currentPlanId?: string | null;
    selfHostPreorderedAtMs?: number | null;
    updatedAtMs?: number;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const result = yield* this.writeRpc<{
        applied: boolean;
        superseded: boolean;
      }>({
        name: "memex_apply_billing_webhook_entitlements",
        args: {
          p_provider: params.provider ?? "stripe",
          p_event_key: params.eventKey,
          p_event_type: params.eventType,
          p_resource_id: params.resourceId,
          p_user_id: params.userId,
          p_product_id: params.productId,
          p_usage_balance_payg_micros_delta:
            params.usageBalancePaygMicrosDelta ?? 0,
          p_set_usage_balance_subscription_micros:
            params.setUsageBalanceSubscriptionMicros ?? null,
          p_status: params.status ?? null,
          p_lemonsqueezy_id: params.subscriptionId ?? null,
          p_current_plan_id: params.currentPlanId ?? null,
          p_updated_at_ms: params.updatedAtMs ?? null,
          p_self_host_preordered_at_ms: params.selfHostPreorderedAtMs ?? null,
        },
        missingRowMessage: "Stripe entitlement fulfillment returned no result",
      });
      if (result.superseded) {
        this.deps.logger.warn(
          "Billing event predates the latest paid period; entitlements unchanged",
          { eventKey: params.eventKey },
        );
      }
      return result.applied;
    });
  }

  setCreditPackFundingReversal(params: {
    provider: BillingWebhookProvider;
    chargeId: string;
    userId: string;
    productId: string;
    grantedMicros: number;
    reversalKey: string;
    cumulativeReversedMicros: number;
    reason: "refund" | "dispute";
    updatedAtMs?: number;
  }): Effect.Effect<
    {
      success: boolean;
      reason: string;
      chargeRecordId: string | null;
      cumulativeReversedMicros: number;
      usageBalancePaygMicros: number;
      usageBalancePaygDeficitMicros: number;
    },
    unknown
  > {
    return this.writeRpc<{
      success: boolean;
      reason: string;
      charge_record_id: string | null;
      cumulative_reversed_micros: number;
      usage_balance_payg_micros: number;
      usage_balance_payg_deficit_micros: number;
    }>({
      name: "memex_set_credit_pack_funding_reversal",
      args: {
        p_provider: params.provider,
        p_charge_id: params.chargeId,
        p_user_id: params.userId,
        p_product_id: params.productId,
        p_granted_micros: params.grantedMicros,
        p_reversal_key: params.reversalKey,
        p_cumulative_reversed_micros: params.cumulativeReversedMicros,
        p_reason: params.reason,
        p_updated_at_ms: params.updatedAtMs ?? Date.now(),
      },
      missingRowMessage: "Credit-pack funding reversal returned no result",
    }).pipe(
      Effect.map((result) => ({
        success: result.success,
        reason: result.reason,
        chargeRecordId: result.charge_record_id,
        cumulativeReversedMicros: Number(result.cumulative_reversed_micros),
        usageBalancePaygMicros: Number(result.usage_balance_payg_micros),
        usageBalancePaygDeficitMicros: Number(
          result.usage_balance_payg_deficit_micros,
        ),
      })),
    );
  }

  claimBillingWebhookEvent(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
    eventType: string;
    resourceId?: string | null;
    userId?: string | null;
    productId?: string | null;
    processedAt: string;
  }): Effect.Effect<boolean, unknown> {
    return this.write(async () => {
      const { error } = await this.deps.db
        .from("billing_webhook_events")
        .insert({
          provider: params.provider,
          event_key: params.eventKey,
          event_type: params.eventType,
          resource_id: params.resourceId ?? null,
          user_id: params.userId ?? null,
          product_id: params.productId ?? null,
          processed_at: params.processedAt,
        });

      if (!error) {
        return true;
      }
      if ((error as PostgresErrorLike).code === "23505") {
        return false;
      }
      throw error;
    });
  }

  releaseBillingWebhookEventClaim(params: {
    provider: BillingWebhookProvider;
    eventKey: string;
  }): Effect.Effect<void, unknown> {
    return this.write(async () => {
      const { error } = await this.deps.db
        .from("billing_webhook_events")
        .delete()
        .eq("provider", params.provider)
        .eq("event_key", params.eventKey);
      if (error) {
        throw error;
      }
    });
  }

  getStripeCustomerId(userId: string): Effect.Effect<string | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("stripe_customers")
        .select("stripe_customer_id")
        .eq("user_id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(Effect.map((data) => data?.stripe_customer_id ?? null));
  }

  /** Stores the customer unless the user already has one, and returns the stored one. */
  saveStripeCustomerId(params: {
    userId: string;
    stripeCustomerId: string;
  }): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* this.write(async () => {
        const { error } = await this.deps.db.from("stripe_customers").upsert(
          {
            user_id: params.userId,
            stripe_customer_id: params.stripeCustomerId,
          },
          { onConflict: "user_id", ignoreDuplicates: true },
        );
        if (error) {
          throw error;
        }
      });
      const storedCustomerId = yield* this.getStripeCustomerId(params.userId);
      if (!storedCustomerId) {
        return yield* Effect.fail(new Error("Stripe customer was not stored"));
      }
      return storedCustomerId;
    });
  }

  getContentEntityType(
    entityId: string,
  ): Effect.Effect<string | null, unknown> {
    return readPostgrestEffect((signal) =>
      this.deps.db
        .from("content_entities")
        .select("type")
        .eq("id", entityId)
        .abortSignal(signal)
        .single(),
    ).pipe(Effect.map((data) => data?.type ?? null));
  }

  getModelCreditBalance(
    userId?: string,
  ): Effect.Effect<ModelCreditBalanceRpcRow, unknown> {
    return Effect.gen({ self: this }, function* () {
      const rows = yield* readPostgrestEffect((signal) =>
        this.deps.db
          .rpc("memex_get_model_credit_balance", { p_user_id: userId })
          .abortSignal(signal),
      );
      const row = rows?.[0];
      if (!row) {
        return yield* Effect.fail(
          new Error("Model-credit balance RPC returned no data"),
        );
      }
      return row;
    });
  }

  getModelCreditActivity(
    userId: string,
  ): Effect.Effect<ModelCreditActivity, unknown> {
    return Effect.all(
      {
        actions: readPostgrestEffect((signal) =>
          this.deps.db
            .from("ai_action_authorizations")
            .select(
              "user_action_id, model_mode, model_id, funding_source, status, fixed_charge_micros, cumulative_provider_cost_usd, cumulative_model_credit_debit_micros, created_at",
            )
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(50)
            .abortSignal(signal),
        ),
        fundingLots: readPostgrestEffect((signal) =>
          this.deps.db
            .from("model_credit_funding_lots")
            .select(
              "id, amount_micros, remaining_micros, reversed_micros, status, created_at",
            )
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(50)
            .abortSignal(signal),
        ),
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map(({ actions, fundingLots }) => ({
        actions: (actions ?? []).map((row) => ({
          userActionId: row.user_action_id,
          modelMode: row.model_mode as "auto" | "custom",
          modelId: row.model_id,
          fundingSource: row.funding_source as "prepaid" | "byok" | null,
          status: row.status as AiActionAuthorizationStatus,
          fixedChargeMicros: Number(row.fixed_charge_micros),
          providerCostUsd: String(row.cumulative_provider_cost_usd),
          modelCreditDebitMicros: Number(
            row.cumulative_model_credit_debit_micros,
          ),
          createdAt: row.created_at,
        })),
        fundingLots: (fundingLots ?? []).map((row) => ({
          fundingLotId: row.id,
          amountMicros: Number(row.amount_micros),
          remainingMicros: Number(row.remaining_micros),
          reversedMicros: Number(row.reversed_micros),
          status: row.status as "available" | "partially_reversed" | "reversed",
          createdAt: row.created_at,
        })),
      })),
    );
  }

  grantModelCredits(params: {
    userId: string;
    provider: string;
    fundingKey: string;
    providerPaymentId?: string | null;
    amountMicros: number;
    metadata?: Record<string, unknown> | null;
  }): Effect.Effect<ModelCreditFundingRpcRow, unknown> {
    return this.writeRpc({
      name: "memex_grant_model_credits",
      args: {
        p_user_id: params.userId,
        p_provider: params.provider,
        p_funding_key: params.fundingKey,
        p_provider_payment_id: params.providerPaymentId ?? null,
        p_amount_micros: params.amountMicros,
        p_metadata: params.metadata ?? {},
      },
      missingRowMessage: "Model-credit grant RPC returned no data",
    });
  }

  setFundingReversal(params: {
    provider: string;
    fundingKey: string;
    reversalKey: string;
    cumulativeReversedMicros: number;
    reason: "refund" | "dispute";
  }): Effect.Effect<ModelCreditReversalRpcRow, unknown> {
    return this.writeRpc({
      name: "memex_set_model_credit_funding_reversal",
      args: {
        p_provider: params.provider,
        p_funding_key: params.fundingKey,
        p_reversal_key: params.reversalKey,
        p_cumulative_reversed_micros: params.cumulativeReversedMicros,
        p_reason: params.reason,
      },
      missingRowMessage: "Model-credit funding reversal RPC returned no data",
    });
  }

  /** A write that has started reports its own result: an interruption waits for it. */
  private write<T>(run: () => Promise<T>): Effect.Effect<T, unknown> {
    return Effect.uninterruptible(
      Effect.tryPromise({ try: run, catch: (error) => error }),
    );
  }

  /** Runs one billing function of the database and returns its only row. */
  private writeRpc<Row>(params: {
    name: string;
    args: Record<string, unknown>;
    missingRowMessage: string;
  }): Effect.Effect<Row, unknown> {
    const client = this.deps.db as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => RpcResponse<Row>;
    };
    return this.write(async () => {
      const { data, error } = await client.rpc(params.name, params.args);
      if (error) {
        throw error;
      }
      const row = data?.[0];
      if (!row) {
        throw new Error(params.missingRowMessage);
      }
      return row;
    });
  }
}
