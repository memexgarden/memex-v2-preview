export const PENDING_CHECKOUT_VARIANT_PARAM = "checkoutVariantId";

export function getPendingCheckoutVariantId(search?: string): string | null {
  return new URLSearchParams(search ?? "").get(PENDING_CHECKOUT_VARIANT_PARAM);
}
