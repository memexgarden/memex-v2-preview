import { Effect } from "effect";
import {
  getErrorMessage,
  reportActionFailure,
  request,
  showToSameAccount,
  type SettingsOperationContext,
} from "./settings-operation-context";
import {
  X_SYNC_OAUTH_SCOPES,
  type ManageXSyncInput,
  type XSyncImportFeed,
} from "@app/common/features/x-sync/types";
import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import { showSavedMessage } from "./settings-route-operations";

export function refreshXDeveloperCredentialStatus(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "runSettingsEffect"
  >,
): Promise<void> {
  return ctx.runSettingsEffect("xDeveloperCredentialStatus", () =>
    showToSameAccount(
      ctx,
      request(() =>
        ctx.deps.bgModules.settings.getXDeveloperCredentialStatus(),
      ),
      (credential) =>
        ctx.setState({
          xDeveloperCredentialStatus: credential,
          xDeveloperCredentialError: null,
        }),
    ).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          ctx.setState({ xDeveloperCredentialError: getErrorMessage(error) }),
        ),
      ),
    ),
  );
}

export function runXSyncAction(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
  input: ManageXSyncInput,
): Promise<void> {
  const userId = ctx.deps.globalLogic.state.user?.id;
  return ctx
    .runSettingsWrite("xSync", () =>
      manageXSync(ctx, input).pipe(
        reportActionFailure(ctx, { context: "settings-x-sync", userId }),
        Effect.asVoid,
      ),
    )
    .catch(() => {
      // The task shows the failure in the X sync row.
    });
}

function manageXSync(
  ctx: Pick<SettingsOperationContext, "deps" | "setState">,
  input: ManageXSyncInput,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const { globalLogic, bgModules } = ctx.deps;
    const account = { expectedUserId: globalLogic.state.user?.id };
    return showToSameAccount(
      ctx,
      request(() => bgModules.settings.manageXSync(input, account)),
      ({ status, estimate }) =>
        ctx.setState({
          xSyncStatus: status,
          ...(estimate ? { xSyncEstimate: estimate } : {}),
        }),
    );
  });
}

function readXSyncStatus(
  ctx: Pick<SettingsOperationContext, "deps" | "setState">,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const { globalLogic, bgModules } = ctx.deps;
    const account = { expectedUserId: globalLogic.state.user?.id };
    return showToSameAccount(
      ctx,
      Effect.tryPromise({
        try: (signal) =>
          bgModules.settings.manageXSync({ action: "status" }, account, {
            signal,
          }),
        catch: (error) => error,
      }),
      ({ status, estimate }) =>
        ctx.setState({
          xSyncStatus: status,
          ...(estimate ? { xSyncEstimate: estimate } : {}),
        }),
    );
  });
}

/** Finishes a connect that left for X and came back with provider tokens. */
export function refreshXSync(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "setState" | "getSignal" | "runSettingsEffect"
  >,
): Promise<void> {
  if (!ctx.deps.globalLogic.state.user?.id) return Promise.resolve();
  return ctx
    .runSettingsEffect("xSync", () => finishXSyncConnect(ctx))
    .catch(() => {
      // The task shows the failure in the X sync row.
    });
}

function finishXSyncConnect(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "getSignal">,
): Effect.Effect<void, unknown> {
  const { globalLogic, bgModules } = ctx.deps;
  const userId = globalLogic.state.user?.id;
  if (!userId) return Effect.void;
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const tokens = yield* request(() =>
        bgModules.auth.consumeXSyncConnectProviderToken({ userId }),
      );
      // The tokens connect X to the account that left for X.
      if (globalLogic.state.user?.id !== userId) return;
      if (tokens?.providerToken && tokens.providerRefreshToken) {
        yield* manageXSync(ctx, {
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
      if (ctx.getSignal().aborted) return;
      // The state of the sync replaces the message above.
      ctx.setState({ xSyncError: null });
      yield* restore(readXSyncStatus(ctx));
    }).pipe(reportActionFailure(ctx, { context: "settings-x-sync", userId })),
  );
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
        if (!userId || !isSameAccount()) return;
        const connectId = yield* request(() =>
          auth.startXSyncConnect({ userId }),
        );
        if (!isSameAccount()) return;
        const link = yield* Effect.tryPromise({
          try: () => {
            const redirectUrl = new URL(window.location.href);
            redirectUrl.searchParams.set("xSyncConnect", "1");
            redirectUrl.searchParams.set("xSyncConnectId", connectId);
            return auth.linkOAuthIdentity("twitter", {
              userId,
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
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
) {
  return runXSyncAction(ctx, {
    action: "connect-own-keys",
  });
}

export function disconnectXSync(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
) {
  return runXSyncAction(ctx, {
    action: "disconnect",
  });
}

export function loadXSyncImportEstimate(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
) {
  return runXSyncAction(ctx, {
    action: "get-import-estimate",
  });
}

export function startXSyncImport(
  ctx: Pick<SettingsOperationContext, "deps" | "setState" | "runSettingsWrite">,
  feeds: XSyncImportFeed[],
) {
  return runXSyncAction(ctx, {
    action: "start-import",
    feeds,
  });
}

export function saveXDeveloperCredentials(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsWrite"
  >,
  credentials: XDeveloperCredentialInput,
): Promise<void> {
  const { bgModules, globalLogic } = ctx.deps;
  const userId = globalLogic.state.user?.id;
  return ctx
    .runSettingsWrite("updateXDeveloperCredentials", () =>
      storeXDeveloperCredentials(ctx, () =>
        bgModules.settings.saveXDeveloperCredentials(credentials, {
          expectedUserId: userId,
        }),
      ).pipe(
        reportActionFailure(ctx, {
          context: "x-developer-credentials-save-failed",
          userId,
        }),
        Effect.asVoid,
      ),
    )
    .catch(() => {
      // The write shows and reports its own failure.
    });
}

export function removeXDeveloperCredentials(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState" | "runSettingsWrite"
  >,
): Promise<void> {
  const { bgModules, globalLogic } = ctx.deps;
  const account = { expectedUserId: globalLogic.state.user?.id };
  return ctx.runSettingsWrite("updateXDeveloperCredentials", () =>
    storeXDeveloperCredentials(ctx, () =>
      bgModules.settings.removeXDeveloperCredentials(account),
    ),
  );
}

function storeXDeveloperCredentials(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "setState"
  >,
  store: () => Promise<XDeveloperCredentialStatus>,
): Effect.Effect<void, unknown> {
  return Effect.sync(() =>
    ctx.setState({ xDeveloperCredentialError: null }),
  ).pipe(
    Effect.andThen(
      showToSameAccount(ctx, request(store), (credential) => {
        ctx.setState({ xDeveloperCredentialStatus: credential });
        showSavedMessage(ctx);
      }),
    ),
    Effect.tapError((error) =>
      Effect.sync(() =>
        ctx.setState({ xDeveloperCredentialError: getErrorMessage(error) }),
      ),
    ),
  );
}
