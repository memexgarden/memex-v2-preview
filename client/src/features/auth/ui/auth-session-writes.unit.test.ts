// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { createApp } from "@/features/core/tests";
import { MemexAuthClientService } from "../services/memex-auth-client-service";
import { toAuthUser } from "../utils/memex-auth-payload";
import { AuthGlobalPlugin } from "./auth-global-plugin";

it.each(["sign-in", "update", "sign-out", "refresh"])(
  "keeps a submitted %s running after the session reader closes",
  async (operation) => {
    const session = {
      access_token: crypto.randomUUID(),
      refresh_token: crypto.randomUUID(),
      expires_at: Date.now() / 1000 + 3600,
      expires_in: 3600,
      token_type: "bearer",
      user: { id: LOCAL_LANDING_DEMO_OWNER_USER_ID },
    };
    localStorage.clear();
    if (operation !== "sign-in") {
      localStorage.setItem(
        "session",
        JSON.stringify({
          ...session,
          user: { ...session.user, email: null },
          expires_at: operation === "refresh" ? 0 : session.expires_at,
        }),
      );
    }
    const submitted = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const request = vi.fn(async () => {
      submitted.resolve();
      await finish.promise;
      return session;
    });
    const client = new MemexAuthClientService({
      request: Object.assign(request, {
        ensureSelected: vi.fn(),
        url: vi.fn(),
      }),
      storageKey: "session",
      storage: localStorage,
      detectSessionInUrl: false,
      observeStorage: () => vi.fn(),
      reportError: vi.fn(),
    });
    const app = createApp();
    const plugin = new AuthGlobalPlugin({
      ...app,
      services: {
        ...app.services,
        auth: {
          getCurrentUser: async () =>
            toAuthUser((await client.getSession())?.user ?? null),
          getCurrentSession: async () => null,
          onAuthStateChanged: (listener) =>
            client.subscribe((value) =>
              listener(toAuthUser(value?.user ?? null)),
            ),
          signOut: () => client.signOut(),
        },
      },
    });
    const write =
      operation === "sign-in"
        ? client.signIn("token?grant_type=password", {}, true)
        : operation === "update"
          ? client.updateUser({})
          : operation === "sign-out"
            ? client.signOut()
            : client.getSession();
    await submitted.promise;
    const starting = plugin.initialize();
    await vi.waitFor(() =>
      expect(plugin.state.loadSessionState).toBe("running"),
    );
    const cancelled = expect(starting).rejects.toBeInstanceOf(
      InitializationCancelledError,
    );
    await plugin.cleanup();
    await cancelled;
    finish.resolve();
    await write;
    const current = await client.getSession();
    expect(request).toHaveBeenCalledOnce();
    if (operation === "sign-out") {
      expect(current).toBeNull();
      expect(localStorage.getItem("session")).toBeNull();
    } else {
      expect(current?.user).toEqual(session.user);
      expect(localStorage.getItem("session")).toBe(JSON.stringify(current));
    }
  },
);
