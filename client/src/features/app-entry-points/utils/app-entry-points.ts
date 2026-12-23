import { PENDING_CHECKOUT_VARIANT_PARAM } from "@/features/checkout-routing/utils/query-params";
import { CHECKOUT_PATH } from "./paths";

export * from "./paths";

export function buildCheckoutUrl(variantId: string): string {
  const params = new URLSearchParams({
    [PENDING_CHECKOUT_VARIANT_PARAM]: variantId,
  });
  return `${CHECKOUT_PATH}?${params}`;
}
