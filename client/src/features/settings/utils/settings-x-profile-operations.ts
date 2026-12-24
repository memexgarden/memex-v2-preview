import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { SettingsOperationContext } from "./settings-operation-context";
import { getMemexUserAvatarUrl } from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  buildXLinkAuthRelayUrl,
  X_LINK_START_QUERY_PARAM,
} from "@/features/auth/types";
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

async function requestLinkedXSession(
  ctx: Pick<SettingsOperationContext, "deps" | "getInputs">,
): Promise<AuthSessionPayload | null> {
  const requestId = generateUUID();
  const popupUrl = buildXLinkAuthRelayUrl(getMemexUrl("/dashboard"), requestId);
  if (typeof window === "undefined") {
    throw new Error("X account linking requires a browser window");
  }
  // The web page starts the link itself: only a sign-in its own
  // auth client started can return a session to it.
  const startUrl = new URL(getMemexUrl("/dashboard"));
  startUrl.searchParams.set(X_LINK_START_QUERY_PARAM, requestId);
  const popup = window.open(
    startUrl.href,
    "memex-auth",
    "popup,width=520,height=720",
  );
  if (!popup) {
    throw new Error("Failed to open X account linking window");
  }
  const relayOrigin = new URL(popupUrl).origin;
  const relayTokensLoad = ctx
    .getInputs()
    .uiCapabilities.auth.loadRelayProviderTokens();
  // The return of the popup reports a failed load.
  relayTokensLoad.catch(() => {});
  return new Promise<AuthSessionPayload>((resolve, reject) => {
    let pollId: number | null = null;
    const cleanup = () => {
      window.removeEventListener("message", handleMessage);
      if (pollId != null) {
        window.clearInterval(pollId);
      }
    };
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== relayOrigin ||
        event.data?.type !== "MEMEX_AUTH_TOKEN" ||
        event.data?.requestId !== requestId ||
        !event.data.session
      ) {
        return;
      }
      cleanup();
      popup.close();
      void ctx.deps.bgModules.auth
        .loginWithToken(event.data.session)
        .then(() => {
          resolve(event.data.session as AuthSessionPayload);
        })
        .catch((error) => {
          reject(error instanceof Error ? error : new Error(String(error)));
        });
    };
    window.addEventListener("message", handleMessage);
    pollId = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error("X account linking window was closed"));
        return;
      }
      try {
        const currentUrl = new URL(popup.location.href);
        if (
          currentUrl.origin !== relayOrigin ||
          currentUrl.searchParams.get("requestId") !== requestId
        ) {
          return;
        }
        const callbackError =
          currentUrl.searchParams.get("error_description") ||
          currentUrl.searchParams.get("error");
        if (callbackError) {
          cleanup();
          popup.close();
          reject(new Error(callbackError));
          return;
        }
        cleanup();
        popup.close();
        void Promise.all([
          ctx.deps.bgModules.auth.refreshIdToken(),
          relayTokensLoad,
        ])
          .then(([session, relayTokens]) => {
            const providerTokens =
              relayTokens.consumeOAuthRelayProviderTokenFromWindow({
                requestId,
                windowObject: popup,
              });
            resolve(
              providerTokens?.providerToken
                ? {
                    ...session,
                    ...providerTokens,
                  }
                : session,
            );
          })
          .catch((error) => {
            reject(error instanceof Error ? error : new Error(String(error)));
          });
      } catch {
        // Ignore cross-origin provider pages until the popup
        // returns to the Memex relay URL.
      }
    }, HOSTED_X_LINK_POPUP_POLL_INTERVAL_MS);
  });
}

async function getCurrentXProviderToken(
  ctx: Pick<SettingsOperationContext, "deps">,
): Promise<string | null> {
  const existingSession = await ctx.deps.bgModules.auth
    .refreshIdToken()
    .catch(() => null);
  if (existingSession?.providerToken) {
    return existingSession.providerToken;
  }
  return null;
}

async function resolveLinkedXProviderToken(
  ctx: Pick<SettingsOperationContext, "deps" | "getInputs">,
): Promise<string | null> {
  const linkedSession = await requestLinkedXSession(ctx);
  if (linkedSession?.providerToken) {
    return linkedSession.providerToken;
  }
  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the X profile sync needs this token also when the page has closed.
  const refreshedSession = await ctx.deps.bgModules.auth.refreshIdToken();
  if (refreshedSession.providerToken) {
    return refreshedSession.providerToken;
  }
  return null;
}

type XProfileContext = Pick<
  SettingsOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "runSettingsTask"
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
            ctx.deps.bgModules.userProfile.syncXProfile({ providerToken }),
          catch: (error) => error,
        });
      }),
    );
  return Effect.tryPromise({
    try: () => getCurrentXProviderToken(ctx),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((providerToken) =>
      providerToken
        ? sync(providerToken)
        : sync(null).pipe(
            Effect.catch((error) =>
              isMissingLinkedXProfileMetadataError(error)
                ? Effect.tryPromise({
                    try: () => resolveLinkedXProviderToken(ctx),
                    catch: (linkError) => linkError,
                  }).pipe(Effect.flatMap(sync))
                : Effect.fail(error),
            ),
          ),
    ),
  );
}

export async function fetchProfileFromX(ctx: XProfileContext): Promise<void> {
  await ctx
    .runSettingsTask("fetchXProfile", () =>
      runBoundaryEffect(fetchProfileFromXEffect(ctx)),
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
    .runSettingsTask("unlinkXProfile", () =>
      runBoundaryEffect(unlinkProfileFromXEffect(ctx)),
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
        try: () => ctx.deps.bgModules.userProfile.unlinkXProfile(),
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
