import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  authUser,
  createAuthBackground,
  settle,
  userDoc,
  type AuthBackgroundTestOptions,
} from "../utils/test-auth-background";
import { setupExtensionSessionLinkNavigation } from "../utils/extension-session-link-navigation";

const origin = "http://127.0.0.1:54321";
const activeProfile = vi.fn();

let navigate: (details: {
  frameId: number;
  tabId: number;
  url: string;
}) => void;
setupExtensionSessionLinkNavigation({
  register: (listener) => {
    navigate = listener;
    return true;
  },
});
const visit = async (tabId: number, url: string) => {
  navigate({ frameId: 0, tabId, url });
  await vi.waitFor(() => expect(activeProfile).toHaveBeenCalled());
  await vi.dynamicImportSettled();
  await settle();
};

const finished: OnboardingPathDoc = {
  ...createInitialOnboardingPath(),
  status: "aborted",
};
const entry = (path: string) => `${origin}${path}?extensionOnboarding=1`;

async function start(options: AuthBackgroundTestOptions = {}) {
  const t = createAuthBackground({
    getActiveBackendProfile: activeProfile,
    sessionLink: true,
    ...options,
  });
  await t.logic.initialize();
  await t.logic.waitForSync().catch(() => undefined);
  await vi.dynamicImportSettled();
  await settle();
  return t;
}
const initialized = expect.stringContaining("function.initialize-user");

beforeEach(() => {
  activeProfile.mockReset();
  activeProfile.mockResolvedValue({
    discovery: { publicOrigin: origin, appUrl: `${origin}/app` },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthBackgroundLogic sign-in link", () => {
  it("records a new session as the link, once", async () => {
    const t = await start({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    expect(t.takeTrace()).toEqual([
      "auth.linkExtensionSession",
      "linkedSession.set session-1",
    ]);
    expect(t.logic.state.syncState).toBe("success");
    t.authListeners.send(t.server.authUser);
    await settle();
    expect(t.takeTrace()).toEqual([]);

    t.server.sessionId = "session-2";
    t.authListeners.send(t.server.authUser);
    await settle();
    expect(t.trace).toEqual([
      "auth.linkExtensionSession",
      "linkedSession.set session-2",
    ]);
  });

  it("tells the extension once about a new link of the web app", async () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { origin, href: `${origin}/`, pathname: "/", search: "" },
      history: { state: { key: "route" }, replaceState },
    });
    const t = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      isWebApp: true,
      sessionLink: true,
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    const release = t.hold("auth.linkExtensionSession");
    await t.logic.initialize();
    await settle();
    expect(replaceState).not.toHaveBeenCalled();

    release();
    await t.logic.waitForSync();
    expect(replaceState.mock.calls).toEqual([[{ key: "route" }, ""]]);

    // The same session again, then the next page load of the web app.
    t.authListeners.send(t.server.authUser);
    await settle();
    const next = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      isWebApp: true,
      sessionLink: true,
      signedInAs: authUser("a"),
      users: [userDoc("a")],
      linkedSessionId: "session-1",
    });
    await next.logic.initialize();
    await next.logic.waitForSync();
    expect(replaceState).toHaveBeenCalledOnce();
    expect(
      [...t.trace, ...next.trace].filter(
        (entry) => entry === "auth.linkExtensionSession",
      ),
    ).toHaveLength(1);
  });

  it("records one link for a sign-in that two tabs of the web app see", async () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { origin, href: `${origin}/`, pathname: "/", search: "" },
      history: { state: null, replaceState },
    });
    const sharedBrowser = {
      storage: new Map<string, unknown>(),
      locks: navigator.locks,
    };
    const tabs = [1, 2].map(() =>
      createAuthBackground({
        getActiveBackendProfile: activeProfile,
        isWebApp: true,
        sessionLink: true,
        signedInAs: authUser("a"),
        users: [userDoc("a")],
        sharedBrowser,
      }),
    );
    const releases = tabs.map((tab) => tab.hold("auth.linkExtensionSession"));
    await Promise.all(tabs.map((tab) => tab.logic.initialize()));
    await settle();
    releases.forEach((release) => release());
    await Promise.all(tabs.map((tab) => tab.logic.waitForSync()));

    expect(
      tabs
        .flatMap((tab) => tab.trace)
        .filter((entry) => entry === "auth.linkExtensionSession"),
    ).toHaveLength(1);
    expect(replaceState).toHaveBeenCalledOnce();
  });

  it("does not link an anonymous session, but remembers it", async () => {
    const t = await start({
      signedInAs: authUser("anon", { isAnonymous: true }),
    });
    expect(t.trace).toEqual(["linkedSession.set session-1"]);
  });

  it("signs in through the link when there is no session", async () => {
    const t = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      sessionLink: true,
    });
    t.server.linkedSession = { user: authUser("a") };
    await t.logic.initialize();
    await t.logic.waitForSync();
    expect(t.trace.filter((line) => !/^(cache|event)/.test(line))).toEqual([
      "auth.restoreLinkedExtensionSession",
      "linkedSession.set session-1",
      initialized,
    ]);
    expect(t.linkedSessionId()).toBe("session-1");
  });

  it("runs once more for requests that come during a run", async () => {
    const t = await start();
    t.takeTrace();
    const release = t.hold("auth.restoreLinkedExtensionSession");
    for (let count = 0; count < 3; count += 1) t.authListeners.send(null);
    await settle();
    expect(t.logic.state.syncState).toBe("running");
    release();
    await settle();
    expect(t.trace).toEqual([
      "auth.restoreLinkedExtensionSession",
      "auth.restoreLinkedExtensionSession",
    ]);
    expect(t.logic.state.syncState).toBe("success");
  });

  it("reports a failed run, and recovers on the next one", async () => {
    const t = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      sessionLink: true,
    });
    t.failures.set("auth.restoreLinkedExtensionSession", new Error("offline"));
    await t.logic.initialize();
    await expect(t.logic.waitForSync()).rejects.toThrow("offline");
    expect(t.trace).toContain("capture offline | Extension sign-in link");
    expect(t.logic.state.syncState).toBe("error");
    t.failures.clear();
    t.authListeners.send(null);
    await settle();
    expect(t.logic.state.syncState).toBe("success");
  });

  it("stops both listeners at cleanup", async () => {
    const t = await start();
    expect(t.authListeners.handlers.size).toBe(2);
    await t.logic.cleanup();
    expect(t.authListeners.handlers.size).toBe(0);
    t.takeTrace();
    navigate({ frameId: 0, tabId: 1, url: `${origin}/dashboard` });
    await settle();
    expect(activeProfile).not.toHaveBeenCalled();
    // The next start takes the navigation that came in between.
    const next = await start();
    expect(activeProfile).toHaveBeenCalledTimes(1);
    await next.logic.cleanup();
  });

  it.each(["cleanup", "change"])(
    "releases a pending web session read on %s",
    async (action) => {
      vi.stubGlobal("window", {
        location: { origin, href: `${origin}/`, pathname: "/", search: "" },
      });
      const t = createAuthBackground({
        getActiveBackendProfile: activeProfile,
        isWebApp: true,
        sessionLink: true,
      });
      const release = t.hold("auth.restoreLinkedExtensionSession");
      const starting = t.logic.initialize();
      await vi.waitFor(() =>
        expect(t.trace).toContain("auth.restoreLinkedExtensionSession"),
      );
      try {
        if (action === "cleanup") {
          const cancelled = expect(starting).rejects.toBeInstanceOf(
            InitializationCancelledError,
          );
          await t.logic.cleanup();
          await cancelled;
          expect(t.authListeners.handlers.size).toBe(0);
        } else {
          const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
          t.authListeners.send(account);
          await starting;
          await expect(t.logic.getCurrentAuthUser()).resolves.toBe(account);
        }
      } finally {
        release();
        await settle();
        await t.logic.cleanup();
      }
    },
  );

  it("restores on the web app before it reports no session", async () => {
    vi.stubGlobal("window", {
      location: { origin, href: `${origin}/`, pathname: "/", search: "" },
    });
    const t = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      isWebApp: true,
      sessionLink: true,
    });
    t.server.linkedSession = { user: authUser("a") };
    await t.logic.initialize();
    expect((await t.logic.getCurrentAuthUser())?.uid).toBe("a");
    expect(t.events).toEqual([]);

    vi.stubGlobal("window", {
      location: { ...window.location, origin: "http://localhost:5173" },
    });
    const other = createAuthBackground({
      getActiveBackendProfile: activeProfile,
      isWebApp: true,
      sessionLink: true,
    });
    await other.logic.initialize();
    expect(other.trace).toEqual(["cache.remove", "event null false"]);
  });
});

describe("AuthBackgroundLogic sign-out", () => {
  it.each([
    ["a", true],
    ["anon", false],
  ])("signs %s out, and removes a link it can have", async (uid, linked) => {
    const t = await start({
      signedInAs: authUser(uid, { isAnonymous: !linked }),
    });
    t.takeTrace();
    await t.logic.signOut();
    expect(t.trace).toEqual([
      ...(linked ? ["auth.unlinkExtensionSession"] : []),
      "cache.remove",
      "auth.signOut",
    ]);
  });

  it("keeps the session when the link cannot be removed", async () => {
    const t = await start({ signedInAs: authUser("a") });
    t.takeTrace();
    t.failures.set("auth.unlinkExtensionSession", new Error("offline"));
    await expect(t.logic.signOut()).rejects.toThrow("offline");
    expect(t.trace).toEqual([
      "auth.unlinkExtensionSession",
      "capture offline | Sign out: remove the extension sign-in link",
    ]);
  });
});

describe("AuthBackgroundLogic onboarding tabs after an extension sign-in", () => {
  const tabs = [
    { id: 1, windowId: 1, url: entry("/auth") },
    { id: 2, windowId: 1, pendingUrl: entry("/get-started") },
    { id: 3, windowId: 1, url: `${origin}/dashboard` },
  ];
  const link = ["auth.linkExtensionSession", "linkedSession.set session-1"];
  const read = ["user.profile a", "cache.set a"];

  it("stores the extension's progress, and keeps one onboarding tab", async () => {
    const t = await start({
      signedInAs: authUser("a"),
      users: [
        userDoc("a", {
          onboardingPath: {
            ...createInitialOnboardingPath(),
            progress: { questionnaire: "2026-01-01" },
          },
        }),
      ],
      tabs,
    });
    expect(t.trace).toEqual([
      ...link,
      ...read,
      "user.update a onboardingPath",
      "cache.set a",
      "event a true",
      expect.stringMatching(/^tabs\.update 1 \{"url":"https?:/),
      "tabs.remove 2",
    ]);
    const stored = t.users.get("a")?.onboardingPath;
    expect(stored?.progress["extension-tutorial-started"]).toEqual(
      expect.any(String),
    );
    expect(t.cachedUser()?.onboardingPath).toEqual(stored);
  });

  it("opens the questionnaire when it is still open", async () => {
    const t = await start({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
      tabs: [tabs[0]],
    });
    expect(t.trace).toEqual([
      ...link,
      ...read,
      `tabs.update 1 {"url":"${entry("/get-started")}"}`,
    ]);
  });

  it("moves the onboarding tab again after the next sign-in", async () => {
    const t = await start({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
      tabs: [tabs[0]],
    });
    t.takeTrace();
    t.server.sessionId = "session-2";
    t.authListeners.send(t.server.authUser);
    await vi.dynamicImportSettled();
    await settle();
    expect(t.trace).toContain(
      `tabs.update 1 {"url":"${entry("/get-started")}"}`,
    );
  });

  it("reports a failed handoff and keeps the link", async () => {
    const t = createAuthBackground({
      sessionLink: true,
      signedInAs: authUser("a"),
      users: [userDoc("a")],
      tabs,
    });
    t.failures.set("tabs.update", new Error("no tab"));
    await t.logic.initialize();
    await t.logic.waitForSync();
    expect(t.trace.at(-1)).toBe(
      "capture no tab | Extension onboarding tab handoff after sign-in",
    );
    expect(t.logic.state.syncState).toBe("success");
  });
});

describe("AuthBackgroundLogic onboarding tabs after a web sign-in", () => {
  /** A signed-out extension that sees tab 1 open `url` after the sign-in. */
  async function signInOnWeb(
    options: AuthBackgroundTestOptions,
    url: string,
    failure?: string,
  ) {
    const t = await start(options);
    t.takeTrace();
    if (failure) t.failures.set(failure, new Error("failed"));
    t.server.linkedSession = { user: authUser("a") };
    await visit(1, url);
    await t.logic.cleanup();
    return t.trace.slice(
      t.trace.findIndex((line) => line.includes("initialize-user")) + 1,
    );
  }
  const dashboard = `${origin}/dashboard`;
  const read = ["user.profile a", "cache.set a"];

  it("keeps the questionnaire tab and closes the sign-in tab", async () => {
    const open = [
      { id: 1, windowId: 1, url: entry("/auth") },
      { id: 2, windowId: 7, url: entry("/get-started") },
    ];
    await expect(
      signInOnWeb({ users: [userDoc("a")], tabs: open }, entry("/auth")),
    ).resolves.toEqual([
      ...read,
      'tabs.update 2 {"active":true}',
      'windows.update 7 {"focused":true}',
      "tabs.remove 1",
    ]);
    // Without a questionnaire tab, the sign-in tab becomes one.
    await expect(
      signInOnWeb({ users: [userDoc("a")], tabs: [open[0]] }, entry("/auth")),
    ).resolves.toEqual([
      ...read,
      `tabs.update 1 {"active":true,"url":"${entry("/get-started")}"}`,
    ]);
  });

  it("opens the next page and closes the onboarding tabs", async () => {
    const trace = await signInOnWeb(
      {
        users: [
          userDoc("a", {
            onboardingPath: finished,
          }),
        ],
        tabs: [
          { id: 1, windowId: 1, url: entry("/auth") },
          { id: 2, windowId: 7, url: entry("/get-started") },
          { id: 3, windowId: 7, url: `${origin}/get-started` },
        ],
      },
      entry("/auth"),
    );
    expect(trace).toEqual([
      ...read,
      `tabs.create ${dashboard}`,
      'windows.update 9 {"focused":true}',
      "tabs.remove 2",
      "tabs.remove 1",
    ]);
  });

  it("goes to the current step of an onboarding that runs", async () => {
    const trace = await signInOnWeb(
      {
        users: [
          userDoc("a", {
            onboardingPath: {
              ...createInitialOnboardingPath(),
              progress: { questionnaire: "2026-01-01" },
              questionnaire: {
                ...createInitialOnboardingPath().questionnaire,
                savingTargets: ["twitter"],
              },
            },
          }),
        ],
        tabs: [{ id: 1, windowId: 1, url: entry("/auth") }],
      },
      entry("/auth"),
    );
    expect(trace.find((line) => line.startsWith("tabs.create"))).toMatch(
      /^tabs\.create https:\/\/(x|twitter)\.com/,
    );
  });

  it("leaves other pages alone", async () => {
    const users = [userDoc("a")];
    for (const url of [dashboard, "https://example.com/"]) {
      const tab = { id: 1, windowId: 1, url };
      await expect(
        signInOnWeb({ users, tabs: [tab] }, dashboard),
      ).resolves.toEqual([]);
    }
    // The tab closed before the sign-in ended.
    await expect(
      signInOnWeb({ users, tabs: [] }, entry("/auth")),
    ).resolves.toEqual([]);
    await expect(
      signInOnWeb(
        {
          users,
          tabs: [{ id: 1, windowId: 1, url: entry("/auth") }],
          tabMethods: ["query", "get"],
        },
        entry("/auth"),
      ),
    ).resolves.toEqual([]);
  });

  it("logs a failed handoff", async () => {
    const trace = await signInOnWeb(
      {
        users: [userDoc("a")],
        tabs: [{ id: 1, windowId: 1, url: entry("/auth") }],
      },
      entry("/auth"),
      "tabs.update",
    );
    expect(trace.at(-1)).toBe(
      "log.error Failed to open onboarding handoff tab after auth sync",
    );
  });

  it("reacts only to pages of the active instance", async () => {
    const t = await start();
    t.takeTrace();
    await visit(1, "https://other.example/dashboard");
    expect(t.trace).toEqual([]);
    navigate({ frameId: 3, tabId: 1, url: dashboard });
    await settle();
    expect(t.trace).toEqual([]);
    activeProfile.mockRejectedValue(new Error("no profile"));
    await visit(1, dashboard);
    expect(t.trace).toEqual([
      "capture no profile | Extension sign-in link: match instance navigation",
    ]);
    await t.logic.cleanup();
  });
});
