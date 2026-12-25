import type { DetachedWindowAPI } from "happy-dom";
import { expect, it, vi } from "vitest";
import { setupAuthAccounts } from "@/features/auth/utils/test-auth-accounts";
import { stubLocationReplace } from "@/features/auth/ui/test-auth-page-logic";
import { setupDashboardLogicTest } from "./test-dashboard-logic";

/** The account menu of a page, with the session of a signed-in account. */
async function openAccountMenu(pageUrl: string) {
  const accounts = await setupAuthAccounts();
  await accounts.signIn(accounts.first);
  await accounts.expectAccount(accounts.first.user.id);
  const { logic } = await setupDashboardLogicTest({
    remote: { auth: { signOut: () => accounts.logic.signOut() } },
  });
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.setURL(pageUrl);
  return { accounts, logic, replace: stubLocationReplace() };
}

it("leaves the tab of a website on its page after a logout in the extension", async () => {
  const { accounts, logic, replace } = await openAccountMenu(
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/208?q=private",
  );

  await logic.logout();

  expect(await accounts.authService.getCurrentUser()).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

it("opens the sign-in page after a logout in the web app", async () => {
  vi.stubEnv("ENVIRONMENT_WEB_APP", "true");
  const { accounts, logic, replace } = await openAccountMenu(
    "https://memex.garden/dashboard",
  );

  await logic.logout();

  expect(await accounts.authService.getCurrentUser()).toBeNull();
  expect(replace).toHaveBeenCalledExactlyOnceWith("/auth");
});
