import type { Browser } from "@e2e-dev/web";
import {
  requireOk,
  serviceHeaders,
  type TestAccount,
} from "./fixtures-backend.ts";

/**
 * Pays the Stripe test-mode Checkout page in the browser's active tab with
 * Stripe's public test card 4242 4242 4242 4242. Stripe's hosted page is
 * outside Memex, and its card form lives in Stripe's own frame, so this
 * adapter reaches into that frame; scenarios cannot. Test mode only: the
 * namespace must hold a `sk_test_` key.
 */
export async function payStripeTestCheckout(browser: Browser): Promise<void> {
  const form = browser.frameLocator(
    'iframe[title="Secure embedded form frame"]',
  );
  const fill = async (label: RegExp, value: string) => {
    const field = form.getByRole("textbox", { name: label }).first();
    await field.waitFor({ state: "visible", timeout: 60_000 });
    await field.fill(value);
  };
  // Memex opens Checkout for the account's Stripe customer, so the email
  // is already filled in. Checkout lists several payment methods; the card form opens on "Card".
  const card = form.getByText("Card", { exact: true }).first();
  await card.waitFor({ state: "visible", timeout: 60_000 });
  await card.click();
  await fill(/Card number/i, "4242 4242 4242 4242");
  await fill(/Expiration/i, "12 / 34");
  await fill(/CVC|Security code/i, "123");
  await fill(/Cardholder name|Name on card/i, "E2E Tester");
  const zip = form.getByRole("textbox", { name: /ZIP|Postal/i }).first();
  if (await zip.isVisible().catch(() => false)) await zip.fill("10001");
  // Exactly "Pay": the Apple Pay and Link buttons start with the same word.
  await form.getByRole("button", { name: "Pay", exact: true }).click();
}

/**
 * Adds the credits of a paid pack to the account, as the server does when
 * Stripe reports the payment. For scenarios about what the app shows next.
 */
export async function addPaidCredits(account: TestAccount): Promise<void> {
  await requireOk("/api/v1/rest/rpc/memex_patch_user_entitlements", {
    method: "POST",
    headers: serviceHeaders(),
    body: JSON.stringify({
      p_user_id: account.id,
      p_usage_balance_payg_micros_delta: 10_000_000,
    }),
    operation: "Paid credits",
  });
}

/** The browser refuses each new value of the open page, as when its storage is full. */
export async function fillBrowserStorage(browser: Browser): Promise<void> {
  await browser.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError",
      );
    };
    return true;
  });
}
