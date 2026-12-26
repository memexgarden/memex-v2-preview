import { expect, it, onTestFinished } from "vitest";
import { settle } from "../utils/test-auth-background";
import {
  PASSWORD,
  SESSION_KEY,
  setupAuthAccounts,
} from "../utils/test-auth-accounts";
import { createAuthFormLogic } from "./test-auth-form-logic";
import { closeAuthPages, createAuthPageLogic } from "./test-auth-page-logic";

it("shows why the session read failed, and sets no password of an account that it did not know", async () => {
  const t = await setupAuthAccounts({ isStarted: false });
  // The session client of a new page has not read the stored session before.
  localStorage.setItem(SESSION_KEY, JSON.stringify(t.first));
  t.expireStoredToken();
  t.server.isOffline = true;
  await t.logic.initialize();
  await settle();
  window.history.replaceState(null, "", "/?mode=recovery");
  onTestFinished(() => window.history.replaceState(null, "", "/"));
  const page = createAuthPageLogic({ authModule: t.logic.remoteInterface });
  onTestFinished(closeAuthPages);
  const { authService } = page.logic.getAuthPageProps();
  const { logic: form } = createAuthFormLogic({ authService });
  onTestFinished(() => form.cleanup());
  await form.initialize();
  form.setPassword(PASSWORD);
  form.setPasswordConfirm(PASSWORD);

  await form.updatePassword();
  expect(form.state.error).toBe("Failed to fetch");

  t.server.isOffline = false;
  await t.signIn(t.second);
  await form.updatePassword();
  expect(t.accountUpdates).toEqual([]);
});
