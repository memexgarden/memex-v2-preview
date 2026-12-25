import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createAuthFormLogic } from "../ui/test-auth-form-logic";
import {
  closeAuthPages,
  createAuthPageLogic,
} from "../ui/test-auth-page-logic";
import {
  settled,
  setupAuthAccounts,
  type AuthAccounts,
} from "../utils/test-auth-accounts";

const SESSION_GONE = () =>
  Response.json(
    { code: "session_not_found", message: "Session expired. Sign in again." },
    { status: 401 },
  );

/** The account is deleted on another device; this client keeps its session. */
async function setupDeletedAccount() {
  const t = await setupAuthAccounts();
  await t.signIn(t.first);
  await t.expectAccount(t.first.user.id);
  await t.sql.query("delete from public.user_profiles where id = $1", [
    t.first.user.id,
  ]);
  t.events.length = 0;
  t.server.sessionReads = 0;
  return t;
}

const expectSignedOut = async (t: AuthAccounts) => {
  await vi.waitFor(async () =>
    expect(await t.usedAccounts()).toEqual({
      session: undefined,
      memory: undefined,
      stored: undefined,
      announced: undefined,
    }),
  );
  expect(t.events.at(-1)).toEqual({
    type: "authStateChanged",
    user: null,
    hasAuthSession: false,
  });
};

describe("AuthBackgroundLogic with the session of a deleted account", () => {
  it("signs out when a page asks for the cached profile", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = SESSION_GONE;

    await t.logic.getCurrentUser();

    await expectSignedOut(t);
  });

  it("signs out when the profile is loaded again", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = SESSION_GONE;

    await settled(t.logic.refreshCurrentUser());

    await expectSignedOut(t);
  });

  it.each<[string, () => Response]>([
    [
      "the connection is lost",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
    [
      "the server cannot reach its database",
      () => Response.json({ code: "internal_error" }, { status: 500 }),
    ],
    [
      "a proxy asks for its own sign-in with a page",
      () =>
        new Response("<h1>401 Authorization Required</h1>", { status: 401 }),
    ],
    [
      "a proxy answers 401 with JSON",
      () => Response.json({ error: "Unauthorized" }, { status: 401 }),
    ],
    [
      "a proxy answers for a server that restarts",
      () => new Response("Bad Gateway", { status: 502 }),
    ],
  ])("keeps the session and asks once when %s", async (_name, answer) => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = answer;

    await settled(t.logic.refreshCurrentUser());
    await settled(t.logic.refreshCurrentUser());

    expect(t.server.sessionReads).toBe(1);
    expect((await t.usedAccounts()).session).toBe(t.first.user.id);
    expect(t.events).not.toContainEqual(
      expect.objectContaining({ hasAuthSession: false }),
    );
  });

  it("asks again after a minute", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = () => new Response("", { status: 503 });
    await settled(t.logic.refreshCurrentUser());

    t.server.answerSessionRead = SESSION_GONE;
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 60_000);
    await settled(t.logic.refreshCurrentUser());

    await expectSignedOut(t);
  });

  it("keeps an account whose profile is not there yet", async () => {
    const t = await setupDeletedAccount();

    await settled(t.logic.refreshCurrentUser());

    expect(t.server.sessionReads).toBe(1);
    expect((await t.usedAccounts()).session).toBe(t.first.user.id);
  });
});

describe("The sign-in page of the extension", () => {
  afterEach(closeAuthPages);

  const openPage = async (t: AuthAccounts) => {
    const page = createAuthPageLogic({
      isWebApp: false,
      authModule: t.logic.remoteInterface,
    });
    const { authService, preflight } = page.logic.getAuthPageProps();
    const form = createAuthFormLogic({ authService, preflight });
    onTestFinished(() => form.logic.cleanup());
    await form.logic.initialize();
    return form.logic.state;
  };

  it("shows the form as the first page after the account was deleted", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = SESSION_GONE;

    expect(await openPage(t)).toMatchObject({
      success: false,
      preflightStage: "ready",
      error: null,
    });
    await expectSignedOut(t);
  });

  it("does not wait for a slow profile read", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = SESSION_GONE;
    const slowRead = Promise.withResolvers<null>();
    onTestFinished(() => slowRead.resolve(null));
    const read = vi
      .spyOn(t.storage.user, "getPageUserProfile")
      .mockReturnValue(slowRead.promise);
    onTestFinished(() => read.mockRestore());

    expect(await openPage(t)).toMatchObject({
      success: false,
      preflightStage: "ready",
    });
    expect(t.server.sessionReads).toBe(1);
  });

  it("takes the stored session when the server needs more than 5 seconds", async () => {
    const t = await setupDeletedAccount();
    const slowAnswer = Promise.withResolvers<Response>();
    onTestFinished(() => slowAnswer.resolve(new Response("", { status: 503 })));
    t.server.answerSessionRead = () => slowAnswer.promise;

    expect(await openPage(t)).toMatchObject({
      success: true,
      preflightStage: "ready",
    });
  }, 15_000);

  it("says that the person is signed in when the server reports an outage", async () => {
    const t = await setupDeletedAccount();
    t.server.answerSessionRead = () => new Response("", { status: 503 });

    expect(await openPage(t)).toMatchObject({
      success: true,
      preflightStage: "ready",
      error: null,
    });
  });
});
