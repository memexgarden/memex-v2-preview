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
