import { expect, it, vi } from "vitest";
import type { AuthService } from "@/features/auth/services/auth-service";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { followBackgroundAuthSession } from "./background-auth-session";

type AuthListener = Parameters<AuthService["onAuthStateChanged"]>[0];

/** The real background modules. Only the session of the browser is a double. */
async function setup() {
  const app = await setupSharedReadApp();
  const { modules, services, firstUser } = app;
  const errorHandling = new InMemoryErrorHandlingService();
  services.errorHandling = errorHandling;
  const listeners = new Set<AuthListener>();
  let signedInUserId: string | null = null;
  let hold: Promise<void> | undefined;
  const sessionUser = () =>
    signedInUserId
      ? { uid: signedInUserId, email: firstUser.email, isAnonymous: false }
      : null;
  const readUser = async () => {
    const user = sessionUser();
    await hold;
    return user;
  };
  services.auth.getCurrentUser = readUser as never;
  services.auth.onAuthStateChanged = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  followBackgroundAuthSession({ modules, services } as never);
  return {
    ...app,
    errorHandling,
    holdSessionReads() {
      const release = Promise.withResolvers<void>();
      hold = release.promise;
      return release.resolve;
    },
    async changeAccount(userId: string | null) {
      signedInUserId = userId;
      const user = sessionUser();
      return Promise.allSettled(
        [...listeners].map(async (notify) => notify(user as never)),
      );
    },
  };
}

it("names the account that signed in", async () => {
  const { changeAccount, errorHandling, firstUser } = await setup();
  await changeAccount(firstUser.id);
  expect(errorHandling.user?.id).toBe(firstUser.id);
}, 30_000);

it("does not name an account that signed out while its profile loads", async () => {
  const { changeAccount, errorHandling, firstUser, holdNext } = await setup();
  const profile = holdNext("memex_get_page_user_profile");
  const signedIn = changeAccount(firstUser.id);
  await profile.reached;
  await changeAccount(null);
  profile.release();
  await signedIn;
  await vi.waitFor(() => expect(errorHandling.user).toBeNull());
}, 30_000);

it("does not name an account again that signed out during a session read", async () => {
  const { changeAccount, errorHandling, firstUser, holdSessionReads } =
    await setup();
  await changeAccount(firstUser.id);
  const release = holdSessionReads();
  const refreshed = changeAccount(firstUser.id);
  const signedOut = changeAccount(null);
  release();
  await Promise.all([refreshed, signedOut]);
  expect(errorHandling.user).toBeNull();
}, 30_000);
