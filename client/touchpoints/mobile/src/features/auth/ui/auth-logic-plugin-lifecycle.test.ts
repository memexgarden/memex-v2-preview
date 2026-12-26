import { randomUUID } from "node:crypto";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import { TestErrorHandlingService } from "~/features/error-handling/services/test-error-handling-service";

// The keys and the shape on the device. A change here signs people out.
const SESSION_KEY = "memex-mobile-native-auth-session-v2:test";
const THEME_KEY = "memex-mobile-shell-color-theme-preference-v1";

const newSession = () => ({
  accessToken: randomUUID(),
  refreshToken: randomUUID(),
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
});
const storedSession = (session: ReturnType<typeof newSession>) =>
  JSON.stringify({ v: 2, storageScope: "test", session });

async function setupTest() {
  const { globalLogic, services, storage } = await setupMobileAppTest({});
  const auth = globalLogic.plugins.auth;
  onTestFinished(() => globalLogic.cleanup());
  await globalLogic.initialize();
  /** Each entry delays or fails one session read. The value stays the stored one. */
  const reads: Promise<void>[] = [];
  const get = storage.asyncStorage.getItem.bind(storage.asyncStorage);
  let readCount = 0;
  storage.asyncStorage.getItem = async (key) => {
    if (key === SESSION_KEY) {
      readCount++;
      await reads.shift();
    }
    return get(key);
  };
  const syncs: Promise<void>[] = [];
  const users: (string | null)[] = [];
  services.revenuecat.syncUser = async (id) => {
    users.push(id);
    await syncs.shift();
  };
  const errors = new TestErrorHandlingService();
  services.errorHandling = errors;
  const identities: unknown[] = [];
  services.errorHandling.setUser = (user) => {
    identities.push(user);
  };
  return {
    auth,
    globalLogic,
    storage,
    services,
    reads,
    readCount: () => readCount,
    capture: errors.errors,
    identities,
    syncs,
    users,
  };
}

describe("Mobile auth session lifecycle", () => {
  it("shares reads only within the same run", async () => {
    const { auth, storage, reads, readCount, capture } = await setupTest();
    const session = newSession();
    await storage.asyncStorage.setItem(SESSION_KEY, storedSession(session));
    const old = Promise.withResolvers<void>();
    const fresh = Promise.withResolvers<void>();
    reads.push(old.promise, fresh.promise);
    const first = auth.loadNativeAuthSession();
    await auth.cleanup();
    await auth.initialize();
    const second = auth.loadNativeAuthSession();
    old.reject(new Error("closed storage"));
    await first;
    const shared = auth.loadNativeAuthSession();
    expect(readCount()).toBe(2);
    expect(auth.state.nativeAuthSessionState).toBe("running");
    expect(capture).toEqual([]);
    fresh.resolve();
    await Promise.all([second, shared]);
    expect(readCount()).toBe(2);
    expect(auth.state.currentAuthSession).toEqual(session);
    expect(auth.state.hasAuthSession).toBe(true);
    expect(auth.state.nativeAuthSessionState).toBe("success");
  });

  it("discards a failed read after explicit sign-out", async () => {
    const { auth, globalLogic, reads, capture } = await setupTest();
    await globalLogic.cleanup();
    const pending = Promise.withResolvers<void>();
    reads.push(pending.promise);
    const load = globalLogic.initialize();
    await vi.waitFor(() =>
      expect(auth.state.nativeAuthSessionState).toBe("running"),
    );
    auth.setNativeAuthSession(null);
    pending.reject(new Error("obsolete read"));
    await load;
    expect(globalLogic.state.loadState).toBe("success");
    expect(auth.state.hasAuthSession).toBe(false);
    expect(auth.state.nativeAuthSessionError).toBeNull();
    expect(auth.state.nativeAuthSessionState).toBe("success");
    expect(capture).toEqual([]);
  });

  it("reports a current read failure and permits a new read", async () => {
    const { auth, reads, capture } = await setupTest();
    const error = new Error("storage unavailable");
    reads.push(Promise.reject(error));
    await auth.loadNativeAuthSession();
    expect(auth.state.nativeAuthSessionError).toBe(error.message);
    expect(auth.state.hasAuthSession).toBe(false);
    expect(capture).toEqual([error]);
    await auth.loadNativeAuthSession();
    expect(auth.state.nativeAuthSessionState).toBe("success");
    expect(auth.state.nativeAuthSessionError).toBeNull();
  });

  it("keeps the new identity when billing finishes logout after login", async () => {
    const { auth, syncs, identities, users } = await setupTest();
    const pending = Promise.withResolvers<void>();
    syncs.push(pending.promise);
    const logout = auth.setWebAuthState({ hasAuthSession: false });
    const userId = randomUUID();
    await auth.setWebAuthState({ hasAuthSession: true, userId });
    expect(users).toEqual([null, userId]);
    pending.resolve();
    await logout;
    expect(auth.state.currentUserId).toBe(userId);
    expect(identities).toEqual([]);
    await auth.setWebAuthState({ hasAuthSession: false });
    expect(identities).toEqual([null]);
  });

  it("keeps the latest billing task active when an earlier sync finishes", async () => {
    const { auth, syncs, users, capture } = await setupTest();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    syncs.push(first.promise, second.promise);
    const userId = randomUUID();
    const logout = auth.setWebAuthState({ hasAuthSession: false });
    const login = auth.setWebAuthState({ hasAuthSession: true, userId });
    expect(users).toEqual([null, userId]);
    first.resolve();
    await logout;
    expect(auth.state.syncWebAuthState).toBe("running");
    const error = new Error("Billing login failed");
    second.reject(error);
    await login;
    expect(auth.state.syncWebAuthState).toBe("error");
    expect(auth.state.syncWebAuthError).toBe(error.message);
    expect(capture).toEqual([error]);
  });

  it("finishes sign-out and reports a failed billing sync", async () => {
    const { auth, syncs, identities, capture } = await setupTest();
    const error = new Error("billing unavailable");
    syncs.push(Promise.reject(error));
    await auth.setWebAuthState({ hasAuthSession: false });
    expect(identities).toEqual([null]);
    expect(capture).toEqual([error]);
  });

  it("keeps a replacement native session and persists it after cleanup", async () => {
    const { auth, globalLogic, storage, syncs, identities } = await setupTest();
    const billing = Promise.withResolvers<void>();
    syncs.push(billing.promise);
    const logout = auth.setWebAuthState({ hasAuthSession: false });
    const write = Promise.withResolvers<void>();
    const save = storage.asyncStorage.setItem.bind(storage.asyncStorage);
    const persisted = Promise.withResolvers<void>();
    storage.asyncStorage.setItem = async (key, value) => {
      await write.promise;
      await save(key, value);
      persisted.resolve();
    };
    const session = newSession();
    auth.setNativeAuthSession(session);
    billing.resolve();
    await logout;
    expect(identities).toEqual([]);
    await globalLogic.cleanup();
    expect(await storage.asyncStorage.getItem(SESSION_KEY)).toBeNull();
    write.resolve();
    await persisted.promise;
    expect(await storage.asyncStorage.getItem(SESSION_KEY)).toBe(
      storedSession(session),
    );
  });

  it("keeps sign-out and theme failures with the original reporter after restart", async () => {
    const { auth, globalLogic, services, storage, capture } = await setupTest();
    const removal = Promise.withResolvers<void>();
    const theme = Promise.withResolvers<void>();
    const save = storage.asyncStorage.setItem.bind(storage.asyncStorage);
    storage.asyncStorage.setItem = (key, value) =>
      key.includes("color-theme-preference") ? save(key, value) : theme.promise;
    storage.asyncStorage.removeItem = () => removal.promise;
    auth.setNativeAuthSession(null);
    globalLogic.setColorTheme("dark");
    await globalLogic.cleanup();
    services.errorHandling = new TestErrorHandlingService();
    await globalLogic.initialize();
    const sessionError = new Error("Session removal failed");
    const themeError = new Error("Theme write failed");
    removal.reject(sessionError);
    theme.reject(themeError);
    await vi.waitFor(() => expect(capture).toHaveLength(2));
    expect(capture).toContain(sessionError);
    expect(capture).toContain(themeError);
    expect(await storage.asyncStorage.getItem(THEME_KEY)).toBe("dark");
  });

  it("reports a late billing failure without changing the restarted session", async () => {
    const { auth, globalLogic, syncs, capture, identities } = await setupTest();
    const pending = Promise.withResolvers<void>();
    syncs.push(pending.promise);
    const logout = auth.setWebAuthState({ hasAuthSession: false });
    await globalLogic.cleanup();
    await globalLogic.initialize();
    await logout;
    const error = new Error("Billing logout failed");
    pending.reject(error);
    await vi.waitFor(() => expect(capture).toEqual([error]));
    expect(auth.state.syncWebAuthState).toBe("pristine");
    expect(identities).toEqual([]);
  });

  it("ignores logout completion from a previous run", async () => {
    const { auth, globalLogic, syncs, identities } = await setupTest();
    const pending = Promise.withResolvers<void>();
    syncs.push(pending.promise);
    const logout = auth.setWebAuthState({ hasAuthSession: false });
    const finished = vi.fn();
    void logout.then(finished);
    await globalLogic.cleanup();
    await globalLogic.initialize();
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce());
    pending.resolve();
    await logout;
    expect(identities).toEqual([]);
  });
});
