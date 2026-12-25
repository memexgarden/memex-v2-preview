import { Effect } from "effect";
import {
  request,
  showToSameAccount,
  type SettingsOperationContext,
} from "./settings-operation-context";
import { getMemexUserAvatarUrl } from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  accessTokenUserId,
  buildXLinkAuthRelayUrl,
  X_LINK_ACCOUNT_QUERY_PARAM,
  X_LINK_START_QUERY_PARAM,
} from "@/features/auth/types";
import {
  AccountChangedError,
  requireSessionUserId,
} from "@/features/core/utils/require-current-account";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  getProfileFromXErrorMessage,
  isMissingLinkedXProfileMetadataError,
} from "./x-profile-errors";
import { showSavedMessage } from "./settings-route-operations";
import {
  getCurrentProfileEditSnapshot,
  requireSameAccountEffect,
  showSavedUserEffect,
} from "./settings-profile-edit-operations";

const HOSTED_X_LINK_POPUP_POLL_INTERVAL_MS = 250;

interface XLinkPopup {
  popup: Window;
  relayOrigin: string;
  requestId: string;
}

function openXLinkPopup(userId: string | undefined): XLinkPopup {
  const requestId = generateUUID();
  const popupUrl = buildXLinkAuthRelayUrl(getMemexUrl("/dashboard"), requestId);
  if (typeof window === "undefined") {
    throw new Error("X account linking requires a browser window");
  }
  // The web page starts the link itself: only a sign-in its own
  // auth client started can return a session to it.
  const startUrl = new URL(getMemexUrl("/dashboard"));
  startUrl.searchParams.set(X_LINK_START_QUERY_PARAM, requestId);
  if (userId) startUrl.searchParams.set(X_LINK_ACCOUNT_QUERY_PARAM, userId);
  const popup = window.open(
    startUrl.href,
    "memex-auth",
    "popup,width=520,height=720",
  );
  if (!popup) {
    throw new Error("Failed to open X account linking window");
  }
  return { popup, relayOrigin: new URL(popupUrl).origin, requestId };
}

/**
 * Waits until the popup sends a session or returns to the Memex relay page.
 * The result is null when the relay page has the session.
 */
function waitForXLinkPopup({
  popup,
  relayOrigin,
  requestId,
}: XLinkPopup): Effect.Effect<AuthSessionPayload | null, Error> {
  return Effect.callback((resume) => {
    const cleanup = () => {
      window.removeEventListener("message", handleMessage);
      window.clearInterval(pollId);
    };
    const finish = (
      result: Effect.Effect<AuthSessionPayload | null, Error>,
    ) => {
      cleanup();
      popup.close();
      resume(result);
    };
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin === relayOrigin &&
        event.data?.type === "MEMEX_AUTH_TOKEN" &&
        event.data?.requestId === requestId &&
        event.data.session
      ) {
        finish(Effect.succeed(event.data.session as AuthSessionPayload));
      }
    };
    const readPopupUrl = () => {
      try {
        return new URL(popup.location.href);
      } catch {
        // The provider pages have another origin until the popup returns.
        return null;
      }
    };
    window.addEventListener("message", handleMessage);
    const pollId = window.setInterval(() => {
      if (popup.closed) {
        finish(Effect.fail(new Error("X account linking window was closed")));
        return;
      }
      const url = readPopupUrl();
      if (
        url?.origin !== relayOrigin ||
        url.searchParams.get("requestId") !== requestId
      ) {
        return;
      }
      const callbackError =
        url.searchParams.get("error_description") ||
        url.searchParams.get("error");
      finish(
        callbackError
          ? Effect.fail(new Error(callbackError))
          : Effect.succeed(null),
      );
    }, HOSTED_X_LINK_POPUP_POLL_INTERVAL_MS);
    return Effect.sync(cleanup);
  });
}

/** The window can have another account than the page that opened it. */
function signInWithLinkedSession(
  auth: SettingsOperationContext["deps"]["bgModules"]["auth"],
  { session, userId }: { session: AuthSessionPayload; userId?: string },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const linkedUserId = yield* Effect.try({
      try: () => accessTokenUserId(session.accessToken),
      catch: (error) => error,
    });
    if (linkedUserId !== userId)
      return yield* Effect.fail(new AccountChangedError());
    yield* requireSessionUserId(auth, userId);
    yield* request(() => auth.loginWithToken(session));
  });
}

function requestLinkedXSessionEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getInputs">,
  userId: string | undefined,
): Effect.Effect<AuthSessionPayload, unknown> {
  const { auth } = ctx.deps.bgModules;
  return Effect.gen(function* () {
    const { link, relayTokensLoad } = yield* Effect.try({
      try: () => {
        const openedLink = openXLinkPopup(userId);
        const load = ctx
          .getInputs()
          .uiCapabilities.auth.loadRelayProviderTokens();
        // The return of the popup reports a failed load.
        load.catch(() => {});
        return { link: openedLink, relayTokensLoad: load };
      },
      catch: (error) => error,
    });
    const linkedSession = yield* waitForXLinkPopup(link);
    if (linkedSession) {
      yield* signInWithLinkedSession(auth, { session: linkedSession, userId });
      return linkedSession;
    }
    const [session, relayTokens] = yield* Effect.all(
      [request(() => auth.refreshIdToken()), request(() => relayTokensLoad)],
      { concurrency: "unbounded" },
    );
    const providerTokens = yield* Effect.try({
      try: () =>
        relayTokens.consumeOAuthRelayProviderTokenFromWindow({
          requestId: link.requestId,
          windowObject: link.popup,
        }),
      catch: (error) => error,
    });
    return providerTokens?.providerToken
      ? { ...session, ...providerTokens }
      : session;
  });
}

function linkedXProviderTokenEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getInputs">,
  userId: string | undefined,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const { providerToken } = yield* requestLinkedXSessionEffect(ctx, userId);
    if (providerToken) return providerToken;
    const refreshed = yield* request(() =>
      ctx.deps.bgModules.auth.refreshIdToken(),
    );
    return refreshed.providerToken || null;
  });
}

type XProfileContext = Pick<
  SettingsOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "runSettingsWrite"
>;

/** Links X in a popup first when the account has no linked X profile. */
function syncXProfileEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getInputs">,
  userId: string | undefined,
) {
  const sync = (providerToken: string | null) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        yield* requireSameAccountEffect(ctx, userId);
        return yield* Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.userProfile.syncXProfile({
              providerToken,
              expectedUserId: userId,
            }),
          catch: (error) => error,
        });
      }),
    );
  return request(() => ctx.deps.bgModules.auth.refreshIdToken()).pipe(
    Effect.map((session) => session?.providerToken || null),
    // Without a stored token, the sync itself finds out what is missing.
    Effect.catch(() => Effect.succeed(null)),
    Effect.flatMap((providerToken) =>
      providerToken
        ? sync(providerToken)
        : sync(null).pipe(
            Effect.catch((error) =>
              isMissingLinkedXProfileMetadataError(error)
                ? linkedXProviderTokenEffect(ctx, userId).pipe(
                    Effect.flatMap(sync),
                  )
                : Effect.fail(error),
            ),
          ),
    ),
  );
}

export async function fetchProfileFromX(ctx: XProfileContext): Promise<void> {
  await ctx
    .runSettingsWrite("fetchXProfile", () =>
      showToSameAccount(ctx, fetchProfileFromXEffect(ctx), () => undefined),
    )
    .catch((error) => {
      ctx.setState({
        profileEditError: getProfileFromXErrorMessage(error),
      });
    });
}

function fetchProfileFromXEffect(
  ctx: XProfileContext,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const userId = ctx.deps.globalLogic.state.user?.id;
      const { profile, user } = yield* syncXProfileEffect(ctx, userId);
      if (profile.profileImageUrl && userId) {
        yield* Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.imageSupport.invalidateImage(
              getMemexUserAvatarUrl(userId, ctx.deps.services.runtimeConfig),
            ),
          catch: (error) => error,
        });
      }
      if (!(yield* showSavedUserEffect(ctx, { userId, user }))) return;
      const { avatarRefreshKey, profileEditSnapshot } = ctx.getState();
      const syncedName = user?.twitterProfile?.displayName?.trim();
      const bio = profile.bio ?? "";
      const twitterHandle = profile.twitterHandle ?? "";
      ctx.setState({
        ...(syncedName ? { editDisplayName: syncedName } : {}),
        editBio: bio,
        editTwitterHandle: twitterHandle,
        ...(profile.profileImageUrl && userId
          ? { avatarRefreshKey: avatarRefreshKey + 1 }
          : {}),
      });
      ctx.setState({
        profileEditSnapshot: profileEditSnapshot
          ? {
              ...profileEditSnapshot,
              ...(syncedName ? { displayName: syncedName } : {}),
              bio,
              twitterHandle,
            }
          : getCurrentProfileEditSnapshot(ctx),
      });
      showSavedMessage(ctx);
    }),
  );
}

export async function unlinkProfileFromX(ctx: XProfileContext): Promise<void> {
  await ctx
    .runSettingsWrite("unlinkXProfile", () =>
      showToSameAccount(ctx, unlinkProfileFromXEffect(ctx), () => undefined),
    )
    .catch((error) => {
      ctx.setState({
        profileEditError:
          error instanceof Error ? error.message : "Failed to unlink X profile",
      });
    });
}

function unlinkProfileFromXEffect(
  ctx: XProfileContext,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const userId = ctx.deps.globalLogic.state.user?.id;
      const { user } = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.userProfile.unlinkXProfile({
            expectedUserId: userId,
          }),
        catch: (error) => error,
      });
      if (!(yield* showSavedUserEffect(ctx, { userId, user }))) return;
      ctx.setState({ editTwitterHandle: "", profileEditError: null });
      const { profileEditSnapshot } = ctx.getState();
      ctx.setState({
        profileEditSnapshot: profileEditSnapshot
          ? { ...profileEditSnapshot, twitterHandle: "" }
          : getCurrentProfileEditSnapshot(ctx),
      });
      showSavedMessage(ctx);
    }),
  );
}
