import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { buildSharedAskPath } from "@app/common/features/core/utils/content/shared-link-url";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatOperationContext } from "./ai-chat-operation-context";

export type AIChatShareLinkContext = Pick<AIChatOperationContext, "getState">;

function getCurrentSharedThreadLink(
  ctx: AIChatShareLinkContext,
): SharedLibraryEntryLinkListItem | null {
  return ctx.getState().threadId
    ? (ctx
        .getState()
        .sharedThreadLinks.find(
          (link) => link.contentId === ctx.getState().threadId,
        ) ?? null)
    : null;
}

export function buildPublicSharedThreadUrl(
  ctx: AIChatShareLinkContext,
  token: string,
  threadId = ctx.getState().threadId,
): string {
  return threadId
    ? getMemexUrl(
        buildSharedAskPath({
          threadContentEntityId: threadId,
          inviteToken: token,
        }),
      )
    : getMemexUrl(`/invite?key=${encodeURIComponent(token)}`);
}

export function releaseSharedThreadLinks(
  ctx: Pick<AIChatOperationContext, "fields" | "getState" | "setState">,
): void {
  ctx.fields.sharedThreadLinksRequest.cancel();
  if (ctx.getState().sharedThreadLinksLoadState !== "running") return;
  ctx.setState({
    sharedThreadLinks: [],
    sharedThreadLinksLoadState: "success",
  });
}

export function loadSharedThreadLinks(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "fields" | "getState" | "setState"
  >,
): Promise<void> {
  return runBoundaryEffect(
    readSharedThreadLinks(ctx, ctx.fields.sharedThreadLinksRequest.start()),
  );
}

function readSharedThreadLinks(
  ctx: Pick<AIChatOperationContext, "deps" | "getState" | "setState">,
  signal: AbortSignal,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    ctx.setState({
      sharedThreadLinksLoadState: "running",
      sharedThreadLinksLoadError: null,
    });
    const { threadId } = ctx.getState();
    const result = yield* Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.search.listSharedLibraryEntryLinks(
          {
            accessMode: "public_link",
            ...(threadId ? { contentId: threadId } : {}),
            contentType: "chatThread",
          },
          { signal },
        ),
      catch: (error) => error,
    });
    if (signal.aborted) return;
    ctx.setState({
      sharedThreadLinks: result.links.filter(
        (link) => link.accessMode === "public_link",
      ),
      sharedThreadLinksLoadState: "success",
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        ctx.setState({
          sharedThreadLinksLoadState: "error",
          sharedThreadLinksLoadError:
            error instanceof Error
              ? error.message
              : "Failed to load shared thread links",
        });
        reportChatError(ctx, error, {
          context: "agent-chat-load-shared-thread-links",
          errorClass: "yellow",
        });
      }),
    ),
  );
}

type CreateSharedThreadLinkContext = Pick<
  AIChatOperationContext,
  "deps" | "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
>;

export function createSharedThreadLink(
  ctx: CreateSharedThreadLinkContext,
): void {
  if (ctx.getState().shareCreationState === "running") return;
  const currentSharedThreadLink = getCurrentSharedThreadLink(ctx);
  if (currentSharedThreadLink) {
    const shareUrl = buildPublicSharedThreadUrl(
      ctx,
      currentSharedThreadLink.publicToken,
    );
    ctx.setState({ shareUrl });
    void ctx.executeTask("shareCreation", () => copyShareUrl(ctx, shareUrl));
    return;
  }
  const canShare =
    !ctx.getInputs().readOnly &&
    Boolean(ctx.getState().threadId) &&
    ctx
      .getState()
      .messages.some((message) => message.llmMessage?.role === "assistant") &&
    !ctx.getState().isStreaming &&
    ctx.getState().threadLoadState !== "running";
  const threadId = ctx.getState().threadId;
  if (!threadId || !canShare) return;
  void ctx.executeTask("shareCreation", () =>
    createAndCopyThreadLink(ctx, threadId),
  );
}

/** Finishes for its own thread, also when another chat opens or this one closes. */
function createAndCopyThreadLink(
  ctx: CreateSharedThreadLinkContext,
  threadId: string,
): Effect.Effect<void, unknown> {
  const signal = ctx.getSignal();
  const isShown = () => !signal.aborted && ctx.getState().threadId === threadId;
  return Effect.gen(function* () {
    const sharedLink = yield* Effect.tryPromise({
      try: () =>
        ctx.deps.bgModules.search.ensureSharedLibraryEntryLink({
          contentId: threadId,
          accessMode: "public_link",
        }),
      catch: (error) => error,
    });
    if (!sharedLink.publicToken) {
      return yield* Effect.fail(
        new Error("The shared thread link was not returned"),
      );
    }
    const shareUrl = buildPublicSharedThreadUrl(
      ctx,
      sharedLink.publicToken,
      threadId,
    );
    if (isShown()) {
      ctx.setState({
        shareUrl,
        sharedThreadLinks: [
          sharedLink,
          ...ctx
            .getState()
            .sharedThreadLinks.filter(
              (link) =>
                link.sharedResourceId !== sharedLink.sharedResourceId &&
                link.contentId !== sharedLink.contentId,
            ),
        ],
      });
    }
    yield* copyShareUrl(ctx, shareUrl);
  }).pipe(
    Effect.catch((error) => {
      if (isShown()) {
        return Effect.fail(
          error instanceof Error
            ? error
            : new Error("Failed to create shared thread link"),
        );
      }
      reportChatError(ctx, error, {
        context: "AI chat share link creation failed",
        errorClass: "red",
      });
      return Effect.void;
    }),
    Effect.uninterruptible,
  );
}

/** The menu shows the link, so a refused copy is no failure. */
function copyShareUrl(
  ctx: Pick<AIChatOperationContext, "deps">,
  shareUrl: string,
): Effect.Effect<void> {
  return Effect.tryPromise(() =>
    copyTextToClipboard(ctx.deps.services.clipboard, shareUrl),
  ).pipe(Effect.ignore);
}
