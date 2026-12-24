import { Effect } from "effect";
import {
  reportActionFailure,
  type SettingsOperationContext,
} from "./settings-operation-context";
import {
  X_SYNC_OAUTH_SCOPES,
  type ManageXSyncInput,
  type XSyncImportFeed,
} from "@app/common/features/x-sync/types";
import type { XDeveloperCredentialInput } from "@app/common/features/twitter/types";
import { showSavedMessage } from "./settings-route-operations";

export async function refreshXDeveloperCredentialStatus(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
): Promise<void> {
  return ctx.runSettingsTask("xDeveloperCredentialStatus", async () => {
    try {
      const credential =
        await ctx.deps.bgModules.settings.getXDeveloperCredentialStatus();
      ctx.setState({
        xDeveloperCredentialStatus: credential,
        xDeveloperCredentialError: null,
      });
    } catch (error) {
      ctx.setState({
        xDeveloperCredentialError:
          error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });
}

export async function runXSyncAction(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
  input: ManageXSyncInput,
): Promise<void> {
  await ctx
    .runSettingsTask("xSync", async () => {
      const output = await ctx.deps.bgModules.settings.manageXSync(input);
      ctx.setState({
        xSyncStatus: output.status,
        ...(output.estimate
          ? {
              xSyncEstimate: output.estimate,
            }
          : {}),
      });
    })
    .catch(() => undefined);
}

// Finishes a connect that left for X and came back with provider tokens.
export async function refreshXSync(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
): Promise<void> {
  const tokens =
    await ctx.deps.bgModules.auth.consumeXSyncConnectProviderToken();
  if (tokens?.providerToken && tokens.providerRefreshToken) {
    await runXSyncAction(ctx, {
      action: "connect",
      providerToken: tokens.providerToken,
      providerRefreshToken: tokens.providerRefreshToken,
    });
    return;
  }
  if (tokens?.providerToken) {
    ctx.setState({
      xSyncError:
        "X did not return a refresh token, so sync could not be connected.",
    });
  }
  await runXSyncAction(ctx, {
    action: "status",
  });
}

/**
 * The page itself leaves for X, so a page that closed first stays in place.
 * The link connects X to the account that asked for it, so the page also stays
 * after an account change.
 */
export function connectXSync(
  ctx: Pick<SettingsOperationContext, "deps" | "runSettingsEffect">,
): Promise<void> {
  const { bgModules, globalLogic } = ctx.deps;
  const { auth } = bgModules;
  const userId = globalLogic.state.user?.id;
  const isSameAccount = () => globalLogic.state.user?.id === userId;
  return ctx
    .runSettingsEffect("xSync", () =>
      Effect.gen(function* () {
        if (!isSameAccount()) return;
        const connectId = yield* Effect.tryPromise({
          try: () => auth.startXSyncConnect(),
          catch: (error) => error,
        });
        if (!isSameAccount()) return;
        const link = yield* Effect.tryPromise({
          try: () => {
            const redirectUrl = new URL(window.location.href);
            redirectUrl.searchParams.set("xSyncConnect", "1");
            redirectUrl.searchParams.set("xSyncConnectId", connectId);
            return auth.linkOAuthIdentity("twitter", {
              scopes: X_SYNC_OAUTH_SCOPES,
              redirectTo: redirectUrl.toString(),
              skipBrowserRedirect: true,
            });
          },
          catch: (error) => error,
        });
        if (!isSameAccount()) return;
        const url = link?.url;
        if (!url) {
          return yield* Effect.fail(
            new Error("Could not connect X. Please try again."),
          );
        }
        yield* Effect.try({
          try: () => window.location.assign(url),
          catch: (error) => error,
        });
      }).pipe(
        reportActionFailure(ctx, { context: "settings-connect-x", userId }),
      ),
    )
    .catch(() => {
      // The task shows the failure in the X sync row.
    });
}

export function connectXSyncWithOwnKeys(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
) {
  return runXSyncAction(ctx, {
    action: "connect-own-keys",
  });
}

export function disconnectXSync(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
) {
  return runXSyncAction(ctx, {
    action: "disconnect",
  });
}

export function loadXSyncImportEstimate(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
) {
  return runXSyncAction(ctx, {
    action: "get-import-estimate",
  });
}

export function startXSyncImport(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsTask">,
  feeds: XSyncImportFeed[],
) {
  return runXSyncAction(ctx, {
    action: "start-import",
    feeds,
  });
}

export async function saveXDeveloperCredentials(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsTask"
  >,
  credentials: XDeveloperCredentialInput,
): Promise<void> {
  try {
    let taskFailure:
      | {
          error: unknown;
        }
      | undefined;
    await ctx
      .runSettingsTask("updateXDeveloperCredentials", async () => {
        try {
          ctx.setState({
            xDeveloperCredentialError: null,
          });
          const credential =
            await ctx.deps.bgModules.settings.saveXDeveloperCredentials(
              credentials,
            );
          ctx.setState({
            xDeveloperCredentialStatus: credential,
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
      });
  } catch (error) {
    ctx.setState({
      xDeveloperCredentialError:
        error instanceof Error ? error.message : String(error),
    });
    // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed credential save is reported also when the page has closed.
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "x-developer-credentials-save-failed",
        errorClass: "yellow",
      },
    });
  }
}

export async function removeXDeveloperCredentials(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsTask"
  >,
): Promise<void> {
  try {
    let taskFailure:
      | {
          error: unknown;
        }
      | undefined;
    await ctx
      .runSettingsTask("updateXDeveloperCredentials", async () => {
        try {
          ctx.setState({
            xDeveloperCredentialError: null,
          });
          const credential =
            await ctx.deps.bgModules.settings.removeXDeveloperCredentials();
          ctx.setState({
            xDeveloperCredentialStatus: credential,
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
      });
  } catch (error) {
    ctx.setState({
      xDeveloperCredentialError:
        error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
