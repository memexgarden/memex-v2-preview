import type {
  SaveNotificationState,
  SaveNotificationTagPickerState,
} from "@/features/global-ui-state/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { KeyboardShortcut } from "@app/common/features/users/types";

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
