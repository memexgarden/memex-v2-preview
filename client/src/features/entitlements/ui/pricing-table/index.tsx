import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { PricingTableLogicDependencies } from "./pricing-table-logic";

export interface PricingTableProps extends PricingTableLogicDependencies {
  logger: LoggerServiceInterface;
  isProduction: boolean;
  hideActionButtons?: boolean;
}
