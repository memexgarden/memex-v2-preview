import { Spinner } from "@/features/core/ui/coss/spinner";
import { Button } from "@/features/core/ui/coss/button";
import { Alert } from "@/features/core/ui/coss/alert";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/features/core/ui/coss/segmented-control";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { FC } from "react";
import type { ChatThreadShareDropdownContentProps } from "../types";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { CheckIcon, LinkIcon } from "@/features/icons/ui";

export const ChatThreadShareDropdownContent: FC<
  ChatThreadShareDropdownContentProps
> = ({
  canCreateLink,
  shareUrl,
  creationState,
  errorMessage,
  existingLink,
  existingLinksLoadState,
  existingLinksError,
  buildExistingLinkUrl,
  onCopyLink,
}) => {
  const resolvedShareUrl =
    shareUrl ?? (existingLink ? buildExistingLinkUrl(existingLink) : "");
  const isLoading =
    creationState === "running" || existingLinksLoadState === "running";
  const resolvedErrorMessage =
    errorMessage ??
    (existingLinksLoadState === "error" ? existingLinksError : null);
  return (
    <div
      data-testid={"chat-thread-share-dropdown"}
      className={cn("flex flex-col gap-3 p-3 box-border", undefined)}
    >
      {isLoading ? (
        <div
          data-testid={"chat-thread-share-loading"}
          className={cn("flex items-center justify-center min-h-36", undefined)}
          style={undefined}
        >
          <Spinner />
        </div>
      ) : (
        <>
          <Button
            disabled={!canCreateLink && !existingLink}
            onClick={onCopyLink}
            variant={"outline"}
            size={"sm"}
          >
            {creationState === "success" ? (
              <CheckIcon className="shrink-0" />
            ) : (
              <LinkIcon className="shrink-0" />
            )}
            {creationState === "success" ? "Copied" : "Copy link"}
          </Button>

          <SegmentedControl
            aria-label="Thread share permission"
            role="group"
            size="sm"
            className="w-full"
          >
            <SegmentedControlItem
              aria-label="Read permission"
              aria-pressed
              data-checked=""
            >
              Read
            </SegmentedControlItem>
            <LazyTooltip
              render={<span className="inline-flex" />}
              placement={"top"}
              content={"Collaborative threads coming Soon"}
            >
              <SegmentedControlItem
                aria-label="Collaborate permission"
                disabled
              >
                Collaborate
              </SegmentedControlItem>
            </LazyTooltip>
          </SegmentedControl>

          <span className={cn(undefined, "text-muted-foreground")}>
            Anyone with this link can view the shared AI chat thread.
          </span>

          {resolvedShareUrl ? (
            <p className="break-all text-sm text-muted-foreground">
              {resolvedShareUrl}
            </p>
          ) : !canCreateLink ? (
            <span className={cn(undefined, "text-muted-foreground")}>
              Send at least one message in the thread before creating a share
              link.
            </span>
          ) : null}

          {resolvedErrorMessage ? (
            <Alert variant={"error"} role={"status"}>
              {resolvedErrorMessage}
            </Alert>
          ) : null}
        </>
      )}
    </div>
  );
};
