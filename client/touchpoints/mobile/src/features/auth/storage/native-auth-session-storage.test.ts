import { describe, expect, it } from "vitest";
import {
  NativeAuthSessionStorage,
  createNativeAuthSessionStorageScope,
} from "./native-auth-session-storage";

const session = {
  accessToken: "access",
  refreshToken: "refresh",
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
};

function setup() {
  const items = new Map<string, string>();
  const asyncStorage = {
    getItem: async (key: string) => items.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: async (key: string) => {
      items.delete(key);
    },
  };
  const open = (backendOrigin: string) =>
    new NativeAuthSessionStorage({
      asyncStorage,
      storageScope: createNativeAuthSessionStorageScope({
        backendOrigin,
        usesProductionBackend: true,
      }),
    });
  return { items, open };
}

describe("NativeAuthSessionStorage", () => {
  it("keeps the session of each backend apart", async () => {
    const { open } = setup();
    const other = { ...session, accessToken: "other" };
    await open("https://one.test").setAuthSession(session);
    expect(await open("https://two.test").getAuthSession()).toBeNull();
    await open("https://two.test").setAuthSession(other);
    expect(await open("https://one.test").getAuthSession()).toEqual(session);
    expect(await open("https://two.test").getAuthSession()).toEqual(other);
  });

  it("does not read a session that another scope stored under its key", async () => {
    const { items, open } = setup();
    await open("https://one.test").setAuthSession(session);
    const [key = "", value = ""] = [...items][0] ?? [];
    items.set(key, value.replace("https://one.test", "https://two.test"));
    expect(await open("https://one.test").getAuthSession()).toBeNull();
  });

  it("removes the session on sign-out", async () => {
    const { items, open } = setup();
    const storage = open("https://one.test");
    await storage.setAuthSession(session);
    await storage.setAuthSession(null);
    expect(await storage.getAuthSession()).toBeNull();
    expect(items.size).toBe(0);
  });
});
