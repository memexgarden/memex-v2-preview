import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import type { EmojiPickerProps } from "../types";

const LazyEmojiPicker = lazySurface<EmojiPickerProps>(
  async () => (await import("./frimousse-picker")).default,
);

export type { EmojiClickData, EmojiPickerProps } from "../types";

export default function EmojiPicker(props: EmojiPickerProps) {
  return <LazyEmojiPicker {...props} />;
}
