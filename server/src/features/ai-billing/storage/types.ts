import type { Effect } from "effect";
import type { ModelCreditActivity } from "@app/common/features/entitlements/types";

export type AiBillingModelCreditBalanceRow = {
  available_micros: number;
  reserved_micros: number;
  deficit_micros: number;
};

export type AiBillingStorageInterface = {
  getModelCreditBalance(
    userId?: string,
  ): Effect.Effect<AiBillingModelCreditBalanceRow, unknown>;
  getModelCreditActivity(
    userId: string,
  ): Effect.Effect<ModelCreditActivity, unknown>;
};
