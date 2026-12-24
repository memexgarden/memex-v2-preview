import { expect, it, onTestFinished, vi } from "vitest";
import {
  authUser,
  createAuthBackground,
  session,
  userDoc,
} from "@/features/auth/utils/test-auth-background";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { MemexSidebarHostMessage } from "../../utils/sidebar-iframe-bridge";
import { ObsidianSidebarLogic } from "./logic";

type HostSession = Extract<
  MemexSidebarHostMessage,
  { type: "memex:host:auth-session" }
>["session"];

/** The sidebar on the real auth background. Only the host and the account server are doubles. */
async function openSidebar() {
  const auth = createAuthBackground({
    signedInAs: authUser("previous"),
    users: [userDoc("next")],
    isObsidian: true,
  });
  auth.server.signInAs = authUser("next");
  const errors: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => {
    errors.push(event);
  });
  let send!: (message: MemexSidebarHostMessage) => void;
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
          auth: auth.logic,
          errorHandling: { events: errorEvents },
        },
      } as never,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return {
    logic,
    auth,
    errors,
    signedInUser: () => auth.server.authUser?.uid ?? null,
    sendSession: (hostSession: HostSession) =>
      send({
        type: "memex:host:auth-session",
        bridgeVersion: 1,
        session: hostSession,
      }),
  };
}

it("applies the sessions of the host in order, also after the sidebar closes", async () => {
  const { logic, auth, signedInUser, sendSession } = await openSidebar();
  const finishSignIn = auth.hold("auth.loginWithCustomToken");
  sendSession(session());
  sendSession(null);
  await vi.waitFor(() =>
    expect(auth.trace).toContain("auth.loginWithCustomToken access"),
  );

  await logic.cleanup();
  expect(signedInUser()).toBe("previous");
  finishSignIn();

  await vi.waitFor(() => expect(signedInUser()).toBeNull());
});

it("reports a failed session once and tries the same session again", async () => {
  const { logic, auth, errors, signedInUser, sendSession } =
    await openSidebar();
  auth.failures.set("auth.loginWithCustomToken", new Error("offline"));
  sendSession(session());
  await vi.waitFor(() => expect(logic.state.authSessionState).toBe("error"));
  expect(logic.state.authSessionError).toBe(
    "Could not sync the Obsidian sign-in session.",
  );
  expect(errors).toHaveLength(1);
  expect(signedInUser()).toBe("previous");

  auth.failures.clear();
  sendSession(session());
  await vi.waitFor(() => expect(logic.state.authSessionState).toBe("success"));
  expect(signedInUser()).toBe("next");
  expect(errors).toHaveLength(1);
});
