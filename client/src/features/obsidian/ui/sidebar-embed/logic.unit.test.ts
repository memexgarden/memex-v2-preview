import { expect, it, onTestFinished, vi } from "vitest";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { MemexSidebarHostMessage } from "../../utils/sidebar-iframe-bridge";
import { ObsidianSidebarLogic } from "./logic";

const SESSION: AuthSessionPayload = {
  accessToken: "access",
  refreshToken: "refresh",
  expiresAt: null,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
};

/** The sidebar with a host and an account service that the test controls. */
async function openSidebar() {
  let send!: (message: MemexSidebarHostMessage) => void;
  const logins: PromiseWithResolvers<void>[] = [];
  const signOut = vi.fn(async () => {});
  const emitDetached = vi.fn();
  const logic = new ObsidianSidebarLogic({
    initialInputs: {
      bridgeService: {
        installOpenExternalUrlBridge: () => () => {},
        listenForHostMessages: (listener) => {
          send = listener;
          return () => {};
        },
        notifyReady: () => {},
        scheduleNextFrame: (callback) => callback(),
      },
      context: {
        bgModules: {
          auth: {
            signOut,
            loginWithToken: () => {
              const login = Promise.withResolvers<void>();
              logins.push(login);
              return login.promise;
            },
          },
          errorHandling: { events: { emitDetached } },
        },
      } as never,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    logic,
    logins,
    signOut,
    emitDetached,
    sendSession: (session: AuthSessionPayload | null) =>
      send({ type: "memex:host:auth-session", bridgeVersion: 1, session }),
  };
}

it("applies the sessions of the host in order, also after the sidebar closes", async () => {
  const { logic, logins, signOut, sendSession } = await openSidebar();
  sendSession(SESSION);
  sendSession(null);
  await vi.waitFor(() => expect(logins).toHaveLength(1));

  await logic.cleanup();
  expect(signOut).not.toHaveBeenCalled();
  logins[0].resolve();

  await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce());
});

it("reports a failed session once and tries the same session again", async () => {
  const { logic, logins, emitDetached, sendSession } = await openSidebar();
  sendSession(SESSION);
  await vi.waitFor(() => expect(logins).toHaveLength(1));
  logins[0].reject(new Error("offline"));
  await vi.waitFor(() => expect(logic.state.authSessionState).toBe("error"));
  expect(logic.state.authSessionError).toBe(
    "Could not sync the Obsidian sign-in session.",
  );
  expect(emitDetached).toHaveBeenCalledOnce();

  sendSession(SESSION);
  await vi.waitFor(() => expect(logins).toHaveLength(2));
  logins[1].resolve();
  await vi.waitFor(() => expect(logic.state.authSessionState).toBe("success"));
});
