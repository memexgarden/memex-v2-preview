import { Effect, Exit } from "effect";
import type { SettingsOperationContext } from "./settings-operation-context";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { RESTORE_PURCHASE_SOURCE } from "../ui/logic-types";
import {
  getCurrentRouteSettings,
  loadSettingsForSettingsRoute,
  loadSensitiveSettingHints,
} from "./settings-route-operations";

export async function checkInstanceAdminAccess(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "getInputs">,
  signal: AbortSignal,
): Promise<void> {
  const context = ctx.getInputs().instanceAdminContext;
  ctx.setState({
    instanceAdminAccess: context ? null : false,
    instanceAdminAccessError: false,
  });
  if (!context) return;
  try {
    const session = await ctx.deps.bgModules.auth.refreshIdToken();
    if (signal.aborted) return;
    const status = await ctx.deps.services.adminUpdate.status({
      publicOrigin: context.publicOrigin,
      accessToken: session.accessToken,
      signal,
    });
    if (signal.aborted) return;
    ctx.setState({ instanceAdminAccess: status != null });
  } catch (error) {
    if (signal.aborted) return;
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "settings-instance-admin-access",
        errorClass: "yellow",
      },
    });
    ctx.setState({
      instanceAdminAccess: false,
      instanceAdminAccessError: true,
    });
  }
}

export function openBillingPortal(
  ctx: Pick<SettingsOperationContext, "deps" | "executeTask">,
): Promise<void> {
  return ctx.executeTask("billingPortal", () =>
    Effect.acquireUseRelease(
      // Open during the click, or the browser blocks the window.
      Effect.sync(() => {
        const portalWindow = window.open("about:blank", "_blank");
        if (portalWindow) portalWindow.opener = null;
        return portalWindow;
      }),
      (portalWindow) =>
        Effect.tryPromise({
          try: () => ctx.deps.bgModules.entitlements.createBillingPortal(),
          catch: (error) => error,
        }).pipe(
          Effect.map(({ portalUrl }) => {
            if (portalWindow) {
              portalWindow.location.replace(portalUrl);
            } else {
              window.open(portalUrl, "_blank", "noopener,noreferrer");
            }
          }),
          Effect.tapError((error) =>
            Effect.sync(() =>
              ctx.deps.bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: {
                  context: "settings-open-billing-portal",
                  errorClass: "yellow",
                },
              }),
            ),
          ),
        ),
      (portalWindow, exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit)) portalWindow?.close();
        }),
    ),
  );
}

export async function refreshEntitlements(
  ctx: Pick<SettingsOperationContext, "deps" | "runSettingsTask">,
): Promise<void> {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("entitlementsRefresh", async () => {
      try {
        await ctx.deps.globalLogic.refreshEntitlementsOnce();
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
}

export function showDeleteAccountConfirmation(
  ctx: Pick<SettingsOperationContext, "setState">,
) {
  ctx.setState({
    showDeleteAccountConfirmation: true,
  });
}

export function focusDeleteAccountConfirmationInput(
  element: HTMLInputElement | null,
) {
  element?.focus();
}

export function hideDeleteAccountConfirmation(
  ctx: Pick<SettingsOperationContext, "setState">,
) {
  ctx.setState({
    showDeleteAccountConfirmation: false,
    deleteAccountConfirmationText: "",
    deleteAccountState: "pristine",
    deleteAccountError: null,
  });
}

export function setDeleteAccountConfirmationText(
  ctx: Pick<SettingsOperationContext, "setState">,
  text: string,
) {
  ctx.setState({
    deleteAccountConfirmationText: text,
  });
}

/** Escape closes the confirmation unless the deletion is running. */
export function handleDeleteAccountConfirmationKeyDown(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  event: {
    key: string;
    defaultPrevented: boolean;
    nativeEvent: { isComposing: boolean };
    stopPropagation(): void;
    preventDefault(): void;
  },
): void {
  event.stopPropagation();
  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (ctx.getState().deleteAccountState !== "running") {
      hideDeleteAccountConfirmation(ctx);
    }
  }
}

export async function confirmDeleteAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "runSettingsTask">,
): Promise<void> {
  try {
    await deleteAccount(ctx);
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed account deletion is reported also when the page has closed.
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "settings-delete-account",
        errorClass: "yellow",
      },
    });
  }
}

export async function deleteAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "runSettingsTask">,
) {
  if (ctx.getState().deleteAccountState === "running") return;
  if (ctx.getState().deleteAccountConfirmationText !== "Delete") {
    return;
  }
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("deleteAccount", async () => {
      try {
        await ctx.deps.bgModules.auth.deleteAccount();
        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the account deletion must finish also when the page has closed.
          await ctx.deps.bgModules.settings.uninstallSelf();
        } catch (error) {
          // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed uninstall is logged also when the page has closed.
          ctx.deps.services.logger.warn("Extension self-uninstall failed", {
            error,
          });
        }
        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the account deletion must finish also when the page has closed.
          await ctx.deps.bgModules.settings.clearLocalAuthToken();
        } catch (error) {
          // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed token clear is logged also when the page has closed.
          ctx.deps.services.logger.warn("Failed to clear local auth token", {
            error,
          });
        }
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
  // oxlint-disable-next-line architecture/logic-signal -- the account is deleted, so the app must leave the signed-in view also after Settings closed.
  window.location.assign(getMemexUrl("/auth"));
}

/**
 * The new key is stored also after the page closes. The reads that show it
 * stop, also when another account signs in.
 */
export function generateMcpApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask" | "runSettingsEffect"
  >,
): Promise<void> {
  const userId = ctx.deps.globalLogic.state.user?.id;
  return ctx
    .runSettingsEffect("generateMcpApiKey", () =>
      Effect.uninterruptibleMask((restore) =>
        Effect.tryPromise({
          try: () => ctx.deps.bgModules.settings.generateMcpApiKey(),
          catch: (error) => error,
        }).pipe(
          Effect.flatMap(({ apiKey }) =>
            restore(showMcpApiKey(ctx, { apiKey, userId })),
          ),
          Effect.tapError((error) =>
            Effect.sync(() =>
              reportFailedMcpApiKey(ctx.deps.bgModules.errorHandling, error),
            ),
          ),
        ),
      ),
    )
    .catch(() => {
      // The task reports the failure beside the API key.
    });
}

function showMcpApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask"
  >,
  { apiKey, userId }: { apiKey: string; userId: string | undefined },
): Effect.Effect<void, unknown> {
  const isSameAccount = () => ctx.deps.globalLogic.state.user?.id === userId;
  return Effect.gen(function* () {
    if (!isSameAccount()) return;
    ctx.setState({ revealedMcpApiKey: apiKey });
    yield* Effect.tryPromise({
      try: () => loadSensitiveSettingHints(ctx),
      catch: (error) => error,
    });
    yield* Effect.tryPromise({
      try: () => loadSettingsForSettingsRoute(ctx),
      catch: (error) => error,
    });
    if (!isSameAccount()) {
      ctx.setState({ revealedMcpApiKey: null });
      return;
    }
    yield* Effect.try({
      try: () => {
        const settings = getCurrentRouteSettings(ctx);
        ctx.setState({
          settingsForSettingsRoute: {
            ...settings,
            mcpServer: {
              ...settings.mcpServer,
              config: { ...settings.mcpServer.config, apiKey },
            },
          },
        });
      },
      catch: (error) => error,
    });
  });
}

function reportFailedMcpApiKey(
  errorHandling: SettingsOperationContext["deps"]["bgModules"]["errorHandling"],
  error: unknown,
): void {
  errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "settings-generate-mcp-key",
      errorClass: "yellow",
    },
  });
}

/** Syncs once Kindle import is set up, otherwise starts the setup. */
export function syncOrSetUpKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask" | "getInputs"
  >,
  hasKindleImportActivated: boolean,
): void {
  void (hasKindleImportActivated
    ? manualSyncKindleImport(ctx)
    : setUpKindleImport(ctx));
}

export async function manualSyncKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "runSettingsTask" | "getInputs"
  >,
) {
  try {
    let taskFailure:
      | {
          error: unknown;
        }
      | undefined;
    await ctx
      .runSettingsTask("kindleManualSync", async () => {
        try {
          await ctx.getInputs().uiCapabilities.kindleImport.forceSync({
            bgModules: ctx.deps.bgModules,
            bridgeService: ctx.deps.services.kindleImportBridge,
          });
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
      kindleManualSyncError:
        error instanceof Error
          ? error.message
          : "Failed to sync Kindle highlights",
    });
  }
}

export async function setUpKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsTask" | "getInputs"
  >,
) {
  try {
    let taskFailure:
      | {
          error: unknown;
        }
      | undefined;
    await ctx
      .runSettingsTask("kindleManualSync", async () => {
        try {
          const settings = getCurrentRouteSettings(ctx);
          const config = settings.kindleImport.config;
          await ctx.getInputs().uiCapabilities.kindleImport.startLoginFlow({
            bgModules: ctx.deps.bgModules,
            bridgeService: ctx.deps.services.kindleImportBridge,
            marketplaceDomain: config.marketplaceDomain ?? undefined,
            syncsPerDay: config.syncsPerDay,
          });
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
      kindleManualSyncError:
        error instanceof Error ? error.message : "Failed to start Kindle setup",
    });
  }
}

export async function restorePurchase(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "executeTask" | "getInputs"
  >,
) {
  await ctx.executeTask("restorePurchase", async () => {
    ctx.setState({
      restorePurchaseResult: null,
    });
    let restoreFailure: string | null = null;
    try {
      const nativeResult = await ctx
        .getInputs()
        .uiCapabilities.entitlements.requestRestorePurchase({
          source: RESTORE_PURCHASE_SOURCE,
        });
      const result =
        nativeResult.outcome === "error"
          ? nativeResult
          : {
              ...nativeResult,
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the purchase restore must finish also when the page has closed.
              ...(await ctx.deps.bgModules.entitlements.restoreIOSPurchase()),
            };
      ctx.setState({
        restorePurchaseResult: result,
      });
      if (result.outcome === "error") {
        restoreFailure = result.error ?? "Could not restore purchase.";
      }
    } catch (error) {
      ctx.setState({
        restorePurchaseResult: {
          requestId: "restore-purchase-error",
          source: RESTORE_PURCHASE_SOURCE,
          outcome: "error",
          error: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
    if (restoreFailure != null) throw new Error(restoreFailure);
  });
}
