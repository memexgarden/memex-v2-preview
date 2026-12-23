import type { ComponentProps } from "react";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import { createPortal } from "react-dom";
import { MOBILE_GLASS_TOP_ICON_CLASS } from "@/features/core/ui/mobile-glass";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import { Button } from "@/features/core/ui/coss/button";
import { Toolbar } from "@/features/core/ui/coss/toolbar";
import { ClockIcon, PlusIcon, Share2Icon, XIcon } from "@/features/icons/ui";

type ButtonClickHandler = ComponentProps<typeof Button>["onClick"];

/** Puts the history, new chat and share buttons into the host's top bar. */
export const AgentChatExternalTopBarButtons = ({
  leadingHost,
  actionsHost,
  shouldShowHistoryButton,
  shouldShowNewChatButton,
  isNewThreadDisabled,
  canShareThread,
  onHistory,
  onCreateNewThread,
  onOpenShareDropdown,
  setShareButtonElement,
}: {
  leadingHost: HTMLElement;
  actionsHost: HTMLElement;
  shouldShowHistoryButton: boolean;
  shouldShowNewChatButton: boolean;
  isNewThreadDisabled: boolean;
  canShareThread: boolean;
  onHistory: ButtonClickHandler;
  onCreateNewThread: ButtonClickHandler;
  onOpenShareDropdown: ButtonClickHandler;
  setShareButtonElement: (element: HTMLButtonElement | null) => void;
}) => (
  <>
    {createPortal(
      <>
        {shouldShowHistoryButton && (
          <div data-ai-chat-history-toggle={"true"} className={"inline-flex"}>
            <GlassButton
              onClick={onHistory}
              size="top-bar"
              aria-label="History"
            >
              <ClockIcon className={MOBILE_GLASS_TOP_ICON_CLASS} />
            </GlassButton>
          </div>
        )}
        {shouldShowNewChatButton && (
          <GlassButton
            disabled={isNewThreadDisabled}
            onClick={onCreateNewThread}
            size="top-bar"
            aria-label="New Chat"
          >
            <PlusIcon className={MOBILE_GLASS_TOP_ICON_CLASS} />
          </GlassButton>
        )}
      </>,
      leadingHost,
    )}
    {createPortal(
      <GlassButton
        ref={(element) => setShareButtonElement(element)}
        disabled={!canShareThread}
        onClick={onOpenShareDropdown}
        size="top-bar"
        className="order-last"
        aria-label="Share thread"
      >
        <Share2Icon className={MOBILE_GLASS_TOP_ICON_CLASS} />
      </GlassButton>,
      actionsHost,
    )}
  </>
);

/** The dashboard's own top bar, shown when the host has no top bar to use. */
export const AgentChatDashboardTopBar = ({
  shouldShowHistoryButton,
  shouldShowNewChatButton,
  isNewThreadDisabled,
  onHistory,
  onCreateNewThread,
}: {
  shouldShowHistoryButton: boolean;
  shouldShowNewChatButton: boolean;
  isNewThreadDisabled: boolean;
  onHistory: ButtonClickHandler;
  onCreateNewThread: ButtonClickHandler;
}) => (
  <div
    className={
      "w-full min-h-14 box-border flex items-center justify-between gap-3"
    }
  >
    <div className={"min-w-0 flex items-center gap-1.5"}>
      {shouldShowHistoryButton && (
        <div data-ai-chat-history-toggle={"true"} className={"inline-flex"}>
          <Button onClick={onHistory} variant="ghost" size="sm">
            <ClockIcon className="shrink-0" />
            {"History"}
          </Button>
        </div>
      )}
    </div>
    <div className={"flex-none flex items-center gap-1.5"}>
      {shouldShowNewChatButton && (
        <Button
          disabled={isNewThreadDisabled}
          onClick={onCreateNewThread}
          variant="secondary"
          size="sm"
        >
          <PlusIcon className="shrink-0" />
          {"New Chat"}
        </Button>
      )}
    </div>
  </div>
);

/** The bar above the thread with the history, new chat and close buttons. */
export const AgentChatInlineToolbar = ({
  shouldShowInlineDashboardHistoryButton,
  shouldShowNewChatButton,
  isNewThreadDisabled,
  onHistory,
  onCreateNewThread,
  onClose,
}: {
  shouldShowInlineDashboardHistoryButton: boolean;
  shouldShowNewChatButton: boolean;
  isNewThreadDisabled: boolean;
  onHistory: ButtonClickHandler;
  onCreateNewThread: ButtonClickHandler;
  onClose: AgentChatViewProps["onClose"];
}) => (
  <div className={"relative p-2 shrink-0 flex items-center border-b"}>
    <Toolbar className={"items-center"}>
      {shouldShowInlineDashboardHistoryButton && (
        <div data-ai-chat-history-toggle={"true"} className={"inline-flex"}>
          <Button onClick={onHistory} variant="ghost" size="sm">
            <ClockIcon className="shrink-0" />
            {"History"}
          </Button>
        </div>
      )}
    </Toolbar>
    <div
      className={
        "absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-2"
      }
    >
      {shouldShowInlineDashboardHistoryButton && shouldShowNewChatButton && (
        <Button
          disabled={isNewThreadDisabled}
          onClick={onCreateNewThread}
          variant="secondary"
          size="sm"
        >
          <PlusIcon className="shrink-0" />
          {"New Chat"}
        </Button>
      )}
      {onClose && (
        <Button
          onClick={onClose}
          aria-label={"Close AI chat"}
          variant="ghost"
          size="icon-sm"
        >
          <XIcon className="shrink-0" />
        </Button>
      )}
    </div>
  </div>
);
