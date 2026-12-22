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
import { mapUserDocToPublicProfile } from "../ui/public-profile";
import type { SettingsLogicDependencies } from "../ui/logic-types";
import { showSavedMessage } from "./settings-route-operations";
import { getCurrentProfileEditSnapshot } from "./settings-profile-edit-operations";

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

export async function fetchProfileFromX(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "runSettingsTask"
  >,
) {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("fetchXProfile", async () => {
      try {
        const providerToken = await getCurrentXProviderToken(ctx);
        let result: Awaited<
          ReturnType<
            SettingsLogicDependencies["bgModules"]["userProfile"]["syncXProfile"]
          >
        >;
        if (providerToken) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the X profile sync must finish also when the page has closed.
          result = await ctx.deps.bgModules.userProfile.syncXProfile({
            providerToken,
          });
        } else {
          try {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the X profile sync must finish also when the page has closed.
            result = await ctx.deps.bgModules.userProfile.syncXProfile({
              providerToken: null,
            });
          } catch (error) {
            if (!isMissingLinkedXProfileMetadataError(error)) {
              throw error;
            }
            const linkedProviderToken = await resolveLinkedXProviderToken(ctx);
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the X profile sync must finish also when the page has closed.
            result = await ctx.deps.bgModules.userProfile.syncXProfile({
              providerToken: linkedProviderToken,
            });
          }
        }
        const syncedDisplayName =
          result.user?.twitterProfile?.displayName?.trim() || null;
        ctx.setState({
          ...(syncedDisplayName
            ? {
                editDisplayName: syncedDisplayName,
              }
            : {}),
          editBio: result.profile.bio ?? "",
          editTwitterHandle: result.profile.twitterHandle ?? "",
        });
        const userId = ctx.deps.globalLogic.state.user?.id;
        if (result.profile.profileImageUrl && userId) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the cached avatar must match the X profile also when the page has closed.
          await ctx.deps.bgModules.imageSupport.invalidateImage(
            getMemexUserAvatarUrl(userId, ctx.deps.services.runtimeConfig),
          );
          ctx.setState({
            avatarRefreshKey: ctx.getState().avatarRefreshKey + 1,
          });
        }
        if (result.user) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the synced profile also when the page has closed. A sign-out during the save can set the old user again; tracked in memex-l94s.
          ctx.deps.globalLogic.setCurrentUser(result.user);
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the synced profile also when the page has closed.
          ctx.deps.globalLogic.cachePublicUserProfile?.(
            mapUserDocToPublicProfile(result.user),
          );
        } else {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the synced profile also when the page has closed.
          await ctx.deps.globalLogic.getCurrentUser?.();
          if (userId) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the synced profile also when the page has closed.
            ctx.deps.globalLogic.clearPublicUserProfileCache?.(userId);
          }
        }
        const { profileEditSnapshot } = ctx.getState();
        ctx.setState({
          profileEditSnapshot: profileEditSnapshot
            ? {
                ...profileEditSnapshot,
                ...(syncedDisplayName
                  ? {
                      displayName: syncedDisplayName,
                    }
                  : {}),
                bio: result.profile.bio ?? "",
                twitterHandle: result.profile.twitterHandle ?? "",
              }
            : getCurrentProfileEditSnapshot(ctx),
        });
        showSavedMessage(ctx);
      } catch (error) {
        taskFailure = {
          error,
        };
        throw error;
      }
    })
    .then(() => {
      if (taskFailure) throw taskFailure.error;
    })
    .catch((error) => {
      ctx.setState({
        profileEditError: getProfileFromXErrorMessage(error),
      });
    });
}

export async function unlinkProfileFromX(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "runSettingsTask"
  >,
) {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("unlinkXProfile", async () => {
      try {
        const result = await ctx.deps.bgModules.userProfile.unlinkXProfile();
        const userId = ctx.deps.globalLogic.state.user?.id;
        const { profileEditSnapshot } = ctx.getState();
        ctx.setState({
          editTwitterHandle: "",
          profileEditSnapshot: profileEditSnapshot
            ? {
                ...profileEditSnapshot,
                twitterHandle: "",
              }
            : getCurrentProfileEditSnapshot(ctx),
          profileEditError: null,
        });
        if (result.user) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the unlinked profile also when the page has closed. A sign-out during the save can set the old user again; tracked in memex-l94s.
          ctx.deps.globalLogic.setCurrentUser(result.user);
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the unlinked profile also when the page has closed.
          ctx.deps.globalLogic.cachePublicUserProfile?.(
            mapUserDocToPublicProfile(result.user),
          );
        } else {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the unlinked profile also when the page has closed.
          await ctx.deps.globalLogic.getCurrentUser?.();
          if (userId) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the app user must match the unlinked profile also when the page has closed.
            ctx.deps.globalLogic.clearPublicUserProfileCache?.(userId);
          }
        }
        showSavedMessage(ctx);
      } catch (error) {
        taskFailure = {
          error,
        };
        throw error;
      }
    })
    .then(() => {
      if (taskFailure) throw taskFailure.error;
    })
    .catch((error) => {
      ctx.setState({
        profileEditError:
          error instanceof Error ? error.message : "Failed to unlink X profile",
      });
    });
}
