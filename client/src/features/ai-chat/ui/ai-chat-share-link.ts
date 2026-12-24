import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { buildSharedAskPath } from "@app/common/features/core/utils/content/shared-link-url";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { copyTextToClipboard } from "@/features/core/utils/clipboard";
import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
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
      }),
    ),
  );
}

export function createSharedThreadLink(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "executeTask" | "getInputs" | "getState" | "setState"
  >,
): void {
  if (ctx.getState().shareCreationState === "running") return;
  const currentSharedThreadLink = getCurrentSharedThreadLink(ctx);
  if (currentSharedThreadLink) {
    const shareUrl = buildPublicSharedThreadUrl(
      ctx,
      currentSharedThreadLink.publicToken,
    );
    ctx.setState({ shareUrl });
    void ctx.executeTask("shareCreation", async () => {
      await copyTextToClipboard(ctx.deps.services.clipboard, shareUrl).catch(
        () => undefined,
      );
    });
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
  void ctx.executeTask("shareCreation", async () => {
    try {
      const sharedLink =
        await ctx.deps.bgModules.search.ensureSharedLibraryEntryLink({
          contentId: threadId,
          accessMode: "public_link",
        });
      if (!sharedLink.publicToken)
        throw new Error("The shared thread link was not returned");
      const shareUrl = buildPublicSharedThreadUrl(ctx, sharedLink.publicToken);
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
      await copyTextToClipboard(ctx.deps.services.clipboard, shareUrl).catch(
        () => undefined,
      );
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? error.message
          : "Failed to create shared thread link",
      );
    }
  });
}
