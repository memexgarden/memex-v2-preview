import { expect, it, vi } from "vitest";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import {
  EntitlementsBackgroundLogic,
  type Deps,
} from "./entitlements-background-logic";

const CARD = { brand: "visa", last4: "4242" };

/** The Logic as one RPC call sees it, with the signal of the caller. */
function openForCaller() {
  const background = createAuthBackground({ signedInAs: authUser("user-1") });
  const logic = new EntitlementsBackgroundLogic(
    background.deps as unknown as Deps,
  );
  const caller = new AbortController();
  const call = Object.assign(Object.create(logic), {
    rpcContext: { signal: caller.signal } as RpcContext,
  }) as EntitlementsBackgroundLogic;
  const waitForCall = (name: string) =>
    vi.waitFor(() =>
      expect(background.trace.some((entry) => entry.includes(name))).toBe(true),
    );
  return { ...background, call, caller, waitForCall };
}

it("ends a card read together with its caller", async () => {
  const t = openForCaller();
  t.server.functionResults["get-saved-card"] = { card: CARD };
  t.hold("function.get-saved-card");

  const card = t.call.getSavedCard();
  await t.waitForCall("function.get-saved-card");
  t.caller.abort(new Error("The view closed"));

  await expect(card).rejects.toThrow("The view closed");
});

it.each([
  ["restoreIOSPurchase", "restore-ios-purchase"],
  ["syncMobilePurchase", "sync-mobile-purchase"],
] as const)("finishes %s after its caller stops", async (method, name) => {
  const t = openForCaller();
  const outcome = { outcome: "up_to_date", entitlement: null };
  t.server.functionResults[name] = outcome;
  const release = t.hold(`function.${name}`);

  const purchase = t.call[method]();
  await t.waitForCall(`function.${name}`);
  t.caller.abort(new Error("The view closed"));
  release();

  await expect(purchase).resolves.toEqual(outcome);
  expect(t.trace.filter((entry) => entry.includes(name))).toHaveLength(1);
});
