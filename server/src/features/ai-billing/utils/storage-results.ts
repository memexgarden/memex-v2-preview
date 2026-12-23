import type { ModelCreditBalance } from "@app/common/features/entitlements/types";
import type { AiBillingModelCreditBalanceRow } from "../storage/types";

export function balanceFromRow(
  row: AiBillingModelCreditBalanceRow,
): ModelCreditBalance {
  return {
    availableMicros: Number(row.available_micros),
    reservedMicros: Number(row.reserved_micros),
    deficitMicros: Number(row.deficit_micros),
  };
}
