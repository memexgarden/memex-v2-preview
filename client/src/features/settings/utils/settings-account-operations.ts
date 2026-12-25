import { Effect, Exit, Fiber } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import {
  getErrorMessage,
  reportActionFailure,
  request,
  showToSameAccount,
  type PurchaseRestore,
  type SettingsOperationContext,
} from "./settings-operation-context";
import type { MobileRestorePurchaseBridgeResult } from "@/features/entitlements/types";
import {
  AccountChangedError,
  readSessionUserId,
} from "@/features/core/utils/require-current-account";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { RESTORE_PURCHASE_SOURCE } from "../ui/logic-types";
import {
  getCurrentRouteSettings,
  readRouteSettings,
  readSensitiveSettingHints,
} from "./settings-route-operations";

/**
 * `signal` belongs to the newest check. The access opens only on the answer of
 * the server for the account that is still signed in.
 */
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
  await runTask({
    name: "instanceAdminAccess",
    deps: ctx.deps,
    signal,
    task: () => readInstanceAdminAccess(ctx, context, signal),
  });
}

function readInstanceAdminAccess(
  { deps, setState }: Pick<SettingsOperationContext, "deps" | "setState">,
  { publicOrigin }: { publicOrigin: string },
  signal: AbortSignal,
): Effect.Effect<void> {
  const { bgModules, globalLogic, services } = deps;
  return Effect.suspend(() => {
    const userId = globalLogic.state.user?.id;
    const isSameAccount = () => globalLogic.state.user?.id === userId;
    return Effect.gen(function* () {
      const { accessToken } = yield* request(() =>
        bgModules.auth.refreshIdToken(),
      );
      if (signal.aborted) return;
      const status = yield* Effect.tryPromise({
        try: (requestSignal) =>
          services.adminUpdate.status({
            publicOrigin,
            accessToken,
            signal: requestSignal,
          }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (isSameAccount()) setState({ instanceAdminAccess: status != null });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "settings-instance-admin-access",
              errorClass: "yellow",
            },
          });
          if (!isSameAccount()) return;
          setState({
            instanceAdminAccess: false,
            instanceAdminAccessError: true,
          });
        }),
      ),
    );
  });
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

export function refreshEntitlements(
  ctx: Pick<SettingsOperationContext, "deps" | "runSettingsEffect">,
): Promise<void> {
  return ctx.runSettingsEffect("entitlementsRefresh", () =>
    Effect.asVoid(
      request(() => ctx.deps.globalLogic.refreshEntitlementsOnce()),
    ),
  );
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

export function confirmDeleteAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "runSettingsWrite">,
): Promise<void> {
  return deleteAccount(ctx).catch(() => {
    // The deletion reports its own failure.
  });
}

export async function deleteAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "runSettingsWrite">,
): Promise<void> {
  if (ctx.getState().deleteAccountState === "running") return;
  if (ctx.getState().deleteAccountConfirmationText !== "Delete") {
    return;
  }
  await ctx.runSettingsWrite("deleteAccount", () => deleteAccountEffect(ctx));
}

/**
 * The account is gone after the first step, so the other steps always follow.
 * They end when another account signed in: its extension and page stay.
 */
function deleteAccountEffect(
  ctx: Pick<SettingsOperationContext, "deps">,
): Effect.Effect<void, unknown> {
  const { auth, settings } = ctx.deps.bgModules;
  const { logger } = ctx.deps.services;
  const userId = ctx.deps.globalLogic.state.user?.id;
  const hasNextAccount = readSessionUserId(auth).pipe(
    Effect.map((current) => current !== undefined && current !== userId),
    Effect.catch(() => Effect.succeed(false)),
  );
  return Effect.gen(function* () {
    if (!userId) return yield* Effect.fail(new AccountChangedError());
    yield* request(() => auth.deleteAccount({ userId }));
    if (yield* hasNextAccount) return;
    yield* request(() => settings.uninstallSelf()).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn("Extension self-uninstall failed", { error }),
        ),
      ),
    );
    yield* request(() => settings.clearLocalAuthToken()).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn("Failed to clear local auth token", { error }),
        ),
      ),
    );
    if (yield* hasNextAccount) return;
    yield* Effect.try({
      try: () => window.location.assign(getMemexUrl("/auth")),
      catch: (error) => error,
    });
  }).pipe(
    reportActionFailure(ctx, { context: "settings-delete-account", userId }),
  );
}

/**
 * The new key is stored also after the page closes. The reads that show it
 * stop, also when another account signs in. The key of that account stays.
 */
export function generateMcpApiKey(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsEffect"
  >,
): Promise<void> {
  const userId = ctx.deps.globalLogic.state.user?.id;
  return ctx
    .runSettingsEffect("generateMcpApiKey", () =>
      Effect.uninterruptibleMask((restore) =>
        request(() =>
          ctx.deps.bgModules.settings.generateMcpApiKey({
            expectedUserId: userId,
          }),
        ).pipe(
          Effect.flatMap(({ apiKey }) =>
            restore(showMcpApiKey(ctx, { apiKey, userId })),
          ),
          reportActionFailure(ctx, {
            context: "settings-generate-mcp-key",
            userId,
          }),
        ),
      ),
    )
    .catch(() => {
      // The task reports the failure beside the API key.
    });
}

/** The account can change during each read, so the key shows after the reads. */
function showMcpApiKey(
  ctx: Pick<SettingsOperationContext, "deps" | "getState" | "setState">,
  { apiKey, userId }: { apiKey: string; userId: string | undefined },
): Effect.Effect<void, unknown> {
  const isSameAccount = () => ctx.deps.globalLogic.state.user?.id === userId;
  return Effect.gen(function* () {
    if (!isSameAccount()) return;
    const hints = yield* Effect.result(readSensitiveSettingHints(ctx));
    const settings = yield* Effect.result(readRouteSettings(ctx));
    // The key is stored, so a failed read does not hide it.
    if (isSameAccount()) ctx.setState({ revealedMcpApiKey: apiKey });
    const sensitiveSettingHints = yield* Effect.fromResult(hints);
    const settingsForSettingsRoute = yield* Effect.fromResult(settings);
    if (!isSameAccount()) return;
    ctx.setState({ sensitiveSettingHints, settingsForSettingsRoute });
    const { mcpServer, ...others } = getCurrentRouteSettings(ctx);
    ctx.setState({
      settingsForSettingsRoute: {
        ...others,
        mcpServer: { ...mcpServer, config: { ...mcpServer.config, apiKey } },
      },
    });
  });
}

/** Syncs once Kindle import is set up, otherwise starts the setup. */
export function syncOrSetUpKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsWrite" | "getInputs"
  >,
  hasKindleImportActivated: boolean,
): void {
  void (hasKindleImportActivated
    ? manualSyncKindleImport(ctx)
    : setUpKindleImport(ctx));
}

export function manualSyncKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "runSettingsWrite" | "getInputs"
  >,
): Promise<void> {
  return runKindleTask(ctx, {
    fallbackError: "Failed to sync Kindle highlights",
    showResult: (notice) =>
      ctx.setState({ kindleManualSyncNotice: notice ?? null }),
    run: () =>
      ctx.getInputs().uiCapabilities.kindleImport.forceSync({
        bgModules: ctx.deps.bgModules,
        bridgeService: ctx.deps.services.kindleImportBridge,
      }),
  });
}

export function setUpKindleImport(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "getState" | "setState" | "runSettingsWrite" | "getInputs"
  >,
): Promise<void> {
  return runKindleTask(ctx, {
    fallbackError: "Failed to start Kindle setup",
    showResult: () => undefined,
    run: () => {
      const { config } = getCurrentRouteSettings(ctx).kindleImport;
      return ctx.getInputs().uiCapabilities.kindleImport.startLoginFlow({
        bgModules: ctx.deps.bgModules,
        bridgeService: ctx.deps.services.kindleImportBridge,
        marketplaceDomain: config.marketplaceDomain ?? undefined,
        syncsPerDay: config.syncsPerDay,
      });
    },
  });
}

function runKindleTask<Result>(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
  {
    run,
    fallbackError,
    showResult,
  }: {
    run: () => Promise<Result>;
    fallbackError: string;
    showResult: (result: Result) => void;
  },
): Promise<void> {
  const { globalLogic } = ctx.deps;
  const userId = globalLogic.state.user?.id;
  const isSameAccount = () => globalLogic.state.user?.id === userId;
  ctx.setState({ kindleManualSyncNotice: null });
  return ctx
    .runSettingsWrite("kindleManualSync", () =>
      request(run).pipe(
        Effect.map((result) => {
          if (isSameAccount()) showResult(result);
        }),
        // The Kindle import has already reported the failure.
        Effect.catch((error) =>
          isSameAccount() ? Effect.fail(error) : Effect.void,
        ),
      ),
    )
    .catch((error) => {
      ctx.setState({
        kindleManualSyncError:
          error instanceof Error ? error.message : fallbackError,
      });
    });
}

/** The app can stay silent, so the page does not wait longer for its answer. */
const RESTORE_PURCHASE_WAIT_MS = 60_000;

type RestoreContext = Pick<
  SettingsOperationContext,
  "deps" | "runtime" | "setState" | "getInputs"
>;

/**
 * A started restore has no time limit and finishes for its account, also after
 * the page closes. Only the page stops its wait, so the user can start again.
 */
export function restorePurchase(
  ctx: RestoreContext & Pick<SettingsOperationContext, "executeTask">,
): Promise<void> {
  return ctx.executeTask("restorePurchase", () =>
    Effect.gen(function* () {
      const restore: PurchaseRestore = {
        userId: ctx.deps.globalLogic.state.user?.id,
        hasReportedFailure: false,
      };
      ctx.runtime.purchaseRestore = restore;
      ctx.setState({ restorePurchaseResult: null });
      const work = yield* requestRestore(ctx, restore).pipe(
        Effect.flatMap((result) => endRestore(ctx, restore, result)),
        Effect.forkDetach({ startImmediately: true }),
      );
      yield* Fiber.await(work).pipe(
        Effect.asVoid,
        Effect.timeoutOrElse({
          duration: RESTORE_PURCHASE_WAIT_MS,
          orElse: () => endRestore(ctx, restore, failedRestore()),
        }),
      );
    }),
  );
}

/** The next account starts without the restore of the previous one. */
export function clearRestoreOfEarlierAccount(
  ctx: Pick<SettingsOperationContext, "deps" | "runtime" | "setState">,
): void {
  const { purchaseRestore } = ctx.runtime;
  if (
    !purchaseRestore ||
    purchaseRestore.userId === ctx.deps.globalLogic.state.user?.id
  ) {
    return;
  }
  ctx.runtime.purchaseRestore = null;
  ctx.setState({
    restorePurchaseState: "pristine",
    restorePurchaseError: null,
    restorePurchaseResult: null,
  });
}

function failedRestore(error?: string): MobileRestorePurchaseBridgeResult {
  return {
    requestId: "restore-purchase-error",
    source: RESTORE_PURCHASE_SOURCE,
    outcome: "error",
    error,
  };
}

function requestRestore(
  { deps, getInputs }: RestoreContext,
  { userId }: PurchaseRestore,
): Effect.Effect<MobileRestorePurchaseBridgeResult> {
  return Effect.gen(function* () {
    const nativeResult = yield* request(() =>
      getInputs().uiCapabilities.entitlements.requestRestorePurchase({
        source: RESTORE_PURCHASE_SOURCE,
      }),
    );
    if (nativeResult.outcome === "error") return nativeResult;
    // The server restores for the account that is signed in now.
    if (deps.globalLogic.state.user?.id !== userId) {
      return failedRestore(
        "Another account signed in before the purchase was restored",
      );
    }
    const restored = yield* request(() =>
      deps.bgModules.entitlements.restoreIOSPurchase(),
    );
    return { ...nativeResult, ...restored };
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(failedRestore(getErrorMessage(error))),
    ),
  );
}

/** Reports a failure one time and shows the result of the newest restore. */
function endRestore(
  ctx: RestoreContext,
  restore: PurchaseRestore,
  result: MobileRestorePurchaseBridgeResult,
): Effect.Effect<void> {
  return Effect.sync(() => {
    const error =
      result.outcome === "error"
        ? new Error(result.error ?? "Could not restore purchase.")
        : null;
    if (error && !restore.hasReportedFailure) {
      restore.hasReportedFailure = true;
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "settings-restore-purchase",
          errorClass: "yellow",
        },
      });
    }
    if (
      ctx.runtime.purchaseRestore !== restore ||
      ctx.deps.globalLogic.state.user?.id !== restore.userId
    ) {
      return;
    }
    ctx.setState({
      restorePurchaseResult: result,
      restorePurchaseState: error ? "error" : "success",
      restorePurchaseError: error?.message ?? null,
    });
  });
}
