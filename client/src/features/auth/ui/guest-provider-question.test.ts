import { expect, it, onTestFinished, vi } from "vitest";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { seedOwnNote } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupAuthAccounts, tokensOf } from "../utils/test-auth-accounts";
import { createAuthFormLogic } from "./test-auth-form-logic";
import { closeAuthPages, createAuthPageLogic } from "./test-auth-page-logic";

const PUBLIC_ORIGIN = "https://memex.example";

/**
 * The sign-in form of the extension on the stored session of an account and on
 * its notes in the database. Only the window of the web app is a double.
 */
async function openSignInForm({ isGuest }: { isGuest: boolean }) {
  const t = await setupAuthAccounts();
  const { note } = await seedOwnNote(t);
  if (isGuest) await t.logic.ensureAnonymousUser();
  Object.defineProperty(window, "location", {
    value: new URL(
      "chrome-extension://jafcdndekgfbdajgmkiogbjackacckdp/options.html#auth",
    ),
  });
  Object.assign(window, {
    [MEMEX_RUNTIME_CONFIG_GLOBAL]: {
      publicOrigin: PUBLIC_ORIGIN,
      capabilities: { oauthProviders: ["google"] },
    },
  });
  vi.stubGlobal(
    MEMEX_RUNTIME_CONFIG_GLOBAL,
    Reflect.get(window, MEMEX_RUNTIME_CONFIG_GLOBAL),
  );
  const windows: { url: URL; closed: boolean; close: () => void }[] = [];
  Object.assign(window, {
    open: (url: string) => {
      const opened = {
        url: new URL(url),
        closed: false,
        close: () => {
          opened.closed = true;
        },
      };
      windows.push(opened);
      return opened;
    },
    close: () => {},
  });
  const page = createAuthPageLogic({
    isWebApp: false,
    authModule: t.logic.remoteInterface as never,
  });
  onTestFinished(closeAuthPages);
  const {
    authService,
    oauthMode,
    providerLeavesGuest,
    preflight: _,
  } = page.logic.getAuthPageProps();
  const { logic: form } = createAuthFormLogic({
    authService,
    oauthMode,
    providerLeavesGuest,
  });
  onTestFinished(() => form.cleanup());
  await form.initialize();
  onTestFinished(form.plugins.confirmation.mountDialog());
  const question = () => form.plugins.confirmation.state.request;
  return {
    ...t,
    form,
    windows,
    question,
    /** The note, as the account of the session can read it. */
    readNote: async () => {
      const { data } = await t.db
        .from("content_entities")
        .select("id")
        .eq("id", note);
      return data?.length;
    },
    sessionAccount: async () => (await t.usedAccounts()).session,
  };
}

it("keeps the session and the notes of a guest who cancels", async () => {
  const t = await openSignInForm({ isGuest: true });
  const signIn = t.form.signInWithOAuth("google");
  await vi.waitFor(() => expect(t.question()).not.toBeNull());

  t.form.plugins.confirmation.cancel();
  await signIn;

  expect(t.windows).toHaveLength(0);
  expect(await t.sessionAccount()).toBe(t.guest.user.id);
  expect((await t.logic.getCurrentAuthUser())?.isAnonymous).toBe(true);
  expect(await t.readNote()).toBe(1);
});

it("opens one window for a guest who continues, and leaves the notes behind", async () => {
  const t = await openSignInForm({ isGuest: true });
  const signIn = t.form.signInWithOAuth("google");
  await vi.waitFor(() => expect(t.question()).not.toBeNull());
  t.form.plugins.confirmation.confirm();
  await vi.waitFor(() => expect(t.windows).toHaveLength(1));
  // Until the other account answers, the guest is still signed in.
  expect(await t.sessionAccount()).toBe(t.guest.user.id);

  const [opened] = t.windows;
  window.dispatchEvent(
    new window.MessageEvent("message", {
      origin: PUBLIC_ORIGIN,
      source: opened as never,
      data: {
        type: "MEMEX_AUTH_TOKEN",
        requestId: opened!.url.searchParams.get("requestId"),
        session: tokensOf(t.second),
      },
    }),
  );
  await signIn;

  expect(t.windows).toHaveLength(1);
  expect(t.form.state).toMatchObject({ success: true, isLeavingGuest: true });
  expect(await t.sessionAccount()).toBe(t.second.user.id);
  expect(await t.readNote()).toBe(0);
});

it("asks a person without a session nothing", async () => {
  const t = await openSignInForm({ isGuest: false });

  void t.form.signInWithOAuth("google");

  await vi.waitFor(() => expect(t.windows).toHaveLength(1));
  expect(t.question()).toBeNull();
});
