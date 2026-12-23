import { readDatabaseRow } from "../../core/storage/database-row-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

export async function readEntitlement(
  storage: CommonDataClient,
  userId: string,
  options?: { signal?: AbortSignal },
): Promise<UsageEntitlement | null> {
  const data = await runBoundaryEffect(
    readDatabaseRow((signal) =>
      storage
        .from("user_profiles")
        .select("entitlements")
        .eq("id", userId)
        .abortSignal(signal)
        .maybeSingle(),
    ),
    options,
  );

  return mapEntitlements(data?.entitlements) ?? null;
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

async function runEntitlementRpcWithRetry<Row>(params: {
  run: () => Promise<{ data: Row[] | null; error: unknown }>;
}): Promise<Row[] | null> {
  for (let attempt = 1; attempt <= ENTITLEMENT_RPC_MAX_ATTEMPTS; attempt++) {
    const { data, error } = await params.run();
    if (!error) {
      return data;
    }

    if (
      !isRetryableEntitlementRpcError(error) ||
      attempt === ENTITLEMENT_RPC_MAX_ATTEMPTS
    ) {
      throw error;
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, ENTITLEMENT_RPC_RETRY_BACKOFF_MS * attempt);
    });
  }

  return null;
}

export async function patchEntitlementsViaRpc(
  deps: UserEntitlementsWriteDeps,
  params: PatchUserEntitlementsInput,
): Promise<UsageEntitlement> {
  const data = await runEntitlementRpcWithRetry<PatchEntitlementsRpcRow>({
    run: () =>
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
  });

  const row = data?.[0];
  if (!row) {
    throw new Error("Entitlement patch RPC returned no data");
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
}

export async function consumeUsageBalanceViaRpc(
  deps: UserEntitlementsWriteDeps,
  input: {
    userId: string;
    usageMicros: number;
    now?: number;
  },
): Promise<ConsumeUserUsageBalanceResult> {
  const data = await runEntitlementRpcWithRetry<ConsumeUsageBalanceRpcRow>({
    run: () =>
      deps.callRpc("memex_consume_user_usage_balance", {
        p_user_id: input.userId,
        p_usage_micros: input.usageMicros,
        p_updated_at_ms: input.now ?? null,
      }),
  });

  const row = data?.[0];
  if (!row) {
    throw new Error("Usage balance consumption RPC returned no data");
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
}
