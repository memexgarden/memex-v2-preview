import type {
  SaveNotificationState,
  SaveNotificationTagPickerState,
} from "@/features/global-ui-state/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  KeyboardShortcut,
  UserSettings,
} from "@app/common/features/users/types";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type {
  RpcCallOptions,
  RpcTransport,
} from "@/features/web-extension-rpc/types";

export type Tab =
  | "notes"
  | "search"
  | "ask-search"
  | "agent-chat"
  | "reader"
  | "settings"
  | "help"
  | "videoTranscript";

export const YOUTUBE_STORAGE_KEYS = {
  isInterfaceVisible: "memex-youtube-interface-visible",
  playbackSpeed: "memex-youtube-playback-speed",
};

export interface SaveNotificationProps {
  notification?: SaveNotificationState;
  onClose?: () => void;
  onAddCredits?: () => void;
  tagPicker?: SaveNotificationTagPickerState;
  onAddTag?: () => void;
  onTagSelected?: (tag: TagEntity) => void;
  onCloseTagPicker?: () => void;
  onInteractionChange?: (kind: "hover" | "focus", active: boolean) => void;
  tagShortcut?: KeyboardShortcut;
}

/** What the standby needs from the account to stand in for the in-page UI. */
export interface PageStandbySettings {
  userId: string;
  theme: "light" | "dark" | "system";
  /** Null when the settings hide the corner button on this page. */
  trigger: {
    position: "top" | "bottom";
    size: "small" | "medium" | "large";
  } | null;
  /** Whether a text selection opens the highlight tooltip on this page. */
  opensOnSelection: boolean;
  shortcuts: UserSettings["shortcuts"];
}

export type PageStandbyPlan =
  | { kind: "load-ui" }
  | { kind: "signed-out" }
  | { kind: "standby"; settings: PageStandbySettings };

export type PersonalPageStatus = Awaited<
  ReturnType<PageInteractionsBackgroundRemoteInterface["getPersonalPageStatus"]>
>;

export interface PageStandbyStatus {
  /** Null when nobody is signed in. */
  userId: string | null;
  externalId: string;
  status: PersonalPageStatus;
}

export type InPageStandbyBackgroundEvent = { type: "nothing" };

export interface InPageStandbyBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<InPageStandbyBackgroundEvent> {
  /** Reads only local data, unless the profile was never cached. */
  readPagePlan(
    params: { url: string },
    options?: RpcCallOptions,
  ): Promise<PageStandbyPlan>;
  readPageStatus(
    params: { url: string },
    options?: RpcCallOptions,
  ): Promise<PageStandbyStatus>;
}

/** What the in-page UI takes over from the standby that loaded it. */
export interface InPageStandbyHandoff {
  rpcTransport: RpcTransport & { isFatalRuntimeChannelCircuitOpen(): boolean };
  /** Sends the errors of the shared transport to the in-page UI. */
  setRpcErrorHandler(handler: InPageRpcErrorHandler): void;
  keyboardShortcuts: KeyboardShortcutsServiceInterface;
  /**
   * The saved status that the standby read for this page, once. Undefined
   * when it read none for this account and page.
   */
  takePageStatus(params: {
    userId: string;
    externalId: string;
  }): Promise<PersonalPageStatus | undefined>;
  /** The corner button that stays until the button of the in-page UI shows. */
  trigger: StandbyTriggerHandoff;
  /** The in-page UI handles its events from now on. */
  handleUiReady(events: EventEmitter<ExtUIEvent>): void;
}

export interface StandbyTriggerHandoff {
  isRevealed(): boolean;
  /** Takes the button away. Returns what the keyboard did on it. */
  release(): StandbyTriggerKeyboard;
}

interface StandbyTriggerKeyboard {
  hasFocus: boolean;
  /** Space went down and did not come up yet. */
  isSpaceDown: boolean;
}

export type InPageRpcErrorHandler = (
  error: unknown,
  context: { moduleName: string; methodName?: string; event?: string },
) => void;
