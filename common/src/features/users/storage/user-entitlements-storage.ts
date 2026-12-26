import { Effect, Schedule } from "effect";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import type {
  ConsumeUserUsageBalanceResult,
  PatchUserEntitlementsInput,
  UsageEntitlement,
} from "@app/common/features/entitlements/types";
import { resolveStoredBillingPlanId } from "@app/common/features/entitlements/types";
import { normalizeUsageMicros } from "@app/common/features/usage-pricing/types";
import { mapEntitlements } from "@app/common/features/users/utils/user-row-mapping";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { isRetryableEntitlementRpcError } from "../utils/users-storage-errors";

const ENTITLEMENT_RPC_MAX_ATTEMPTS = 4;
const ENTITLEMENT_RPC_RETRY_BACKOFF_MS = 40;

export type EntitlementResolution =
  | {
      status: "ok";
      entitlement: UsageEntitlement;
    }
  | {
      status: "missing_profile" | "missing_entitlements";
      entitlement: null;
    };

type ConsumeUsageBalanceRpcRow = {
  success: boolean | null;
  reason: string | null;
  usage_balance_payg_micros: number | null;
  usage_balance_subscription_micros: number | null;
};

type PatchEntitlementsRpcRow = {
  created_at_ms: number | null;
  updated_at_ms: number | null;
  status: string | null;
  lemonsqueezy_id: string | null;
  current_plan_id: string | null;
  usage_balance_payg_micros: number | null;
  usage_balance_subscription_micros: number | null;
};

/** What an atomic entitlement write needs from the users storage. */
export interface UserEntitlementsWriteDeps {
  callRpc: <Row>(
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: Row[] | null; error: unknown }>;
  clearUserCache: (userId: string) => void;
}

export function readEntitlement(
  storage: CommonDataClient,
  userId: string,
): Effect.Effect<UsageEntitlement | null> {
  return readDatabaseRow((signal) =>
    storage
      .from("user_profiles")
      .select("entitlements")
      .eq("id", userId)
      .abortSignal(signal)
      .maybeSingle(),
  ).pipe(Effect.map((data) => mapEntitlements(data?.entitlements) ?? null));
}

export async function readEntitlementResolution(
  storage: CommonDataClient,
  userId: string,
): Promise<EntitlementResolution> {
  const { data, error } = await storage
    .from("user_profiles")
    .select("entitlements")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    return {
      status: "missing_profile",
      entitlement: null,
    };
  }

  const entitlement = mapEntitlements(data.entitlements);
  if (!entitlement) {
    return {
      status: "missing_entitlements",
      entitlement: null,
    };
  }

  return {
    status: "ok",
    entitlement,
  };
}

/** Runs one atomic write. A lock conflict changed nothing, so it runs again. */
function runEntitlementRpcWithRetry<Row>(
  run: () => Promise<{ data: Row[] | null; error: unknown }>,
): Effect.Effect<Row | undefined, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
    Effect.flatMap(({ data, error }) =>
      error ? Effect.fail(error) : Effect.succeed(data?.[0]),
    ),
    Effect.retry({
      while: isRetryableEntitlementRpcError,
      schedule: Schedule.recurs(ENTITLEMENT_RPC_MAX_ATTEMPTS - 1).pipe(
        Schedule.addDelay(({ attempt }) =>
          Effect.succeed(ENTITLEMENT_RPC_RETRY_BACKOFF_MS * attempt),
        ),
      ),
    }),
    Effect.uninterruptible,
  );
}

export function patchEntitlementsViaRpc(
  deps: UserEntitlementsWriteDeps,
  params: PatchUserEntitlementsInput,
): Effect.Effect<UsageEntitlement, unknown> {
  return Effect.gen(function* () {
    const row = yield* runEntitlementRpcWithRetry<PatchEntitlementsRpcRow>(() =>
      deps.callRpc("memex_patch_user_entitlements", {
        p_user_id: params.userId,
        p_usage_balance_payg_micros_delta:
          params.usageBalancePaygMicrosDelta ?? 0,
        p_usage_balance_subscription_micros_delta:
          params.usageBalanceSubscriptionMicrosDelta ?? 0,
        p_set_usage_balance_payg_micros:
          params.setUsageBalancePaygMicros ?? null,
        p_set_usage_balance_subscription_micros:
          params.setUsageBalanceSubscriptionMicros ?? null,
        p_status: params.status ?? null,
        p_lemonsqueezy_id: params.lemonsqueezyId ?? null,
        p_current_plan_id: params.currentPlanId ?? null,
        p_updated_at_ms: params.updatedAt ?? null,
        p_self_host_preordered_at_ms: params.selfHostPreorderedAt ?? null,
      }),
    );
    if (!row) {
      return yield* Effect.fail(
        new Error("Entitlement patch RPC returned no data"),
      );
    }
    deps.clearUserCache(params.userId);

    return {
      createdAt: Number(row.created_at_ms ?? params.updatedAt ?? Date.now()),
      updatedAt: Number(row.updated_at_ms ?? params.updatedAt ?? Date.now()),
      status:
        row.status === "cancelled"
          ? "cancelled"
          : row.status === "pristine"
            ? "pristine"
            : "active",
      lemonsqueezyId: row.lemonsqueezy_id ?? undefined,
      currentPlanId: resolveStoredBillingPlanId(row.current_plan_id),
      usageBalancePaygMicros: normalizeUsageMicros(
        Number(row.usage_balance_payg_micros ?? 0),
      ),
      usageBalanceSubscriptionMicros: normalizeUsageMicros(
        Number(row.usage_balance_subscription_micros ?? 0),
      ),
    };
  });
}

export function consumeUsageBalanceViaRpc(
  deps: UserEntitlementsWriteDeps,
  input: {
    userId: string;
    usageMicros: number;
    now?: number;
  },
): Effect.Effect<ConsumeUserUsageBalanceResult, unknown> {
  return Effect.gen(function* () {
    const row = yield* runEntitlementRpcWithRetry<ConsumeUsageBalanceRpcRow>(
      () =>
        deps.callRpc("memex_consume_user_usage_balance", {
          p_user_id: input.userId,
          p_usage_micros: input.usageMicros,
          p_updated_at_ms: input.now ?? null,
        }),
    );
    if (!row) {
      return yield* Effect.fail(
        new Error("Usage balance consumption RPC returned no data"),
      );
    }
    if (row.success === true) {
      deps.clearUserCache(input.userId);
    }

    return {
      success: row.success === true,
      reason:
        row.reason === "insufficient_usage_balance" ||
        row.reason === "missing_profile" ||
        row.reason === "missing_entitlements"
          ? row.reason
          : "ok",
      remainingUsageBalance: {
        usageBalancePaygMicros: normalizeUsageMicros(
          Number(row.usage_balance_payg_micros ?? 0),
        ),
        usageBalanceSubscriptionMicros: normalizeUsageMicros(
          Number(row.usage_balance_subscription_micros ?? 0),
        ),
      },
    };
  });
}
