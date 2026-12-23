import { lazySurface } from "@/features/core/ui/lazy-surface";
import type { EmojiPickerProps } from "./types";

const LazyEmojiPicker = lazySurface<EmojiPickerProps>(
  async () => (await import("./frimousse-picker")).default,
);

export type { EmojiPickerProps } from "./types";

export default function EmojiPicker(props: EmojiPickerProps) {
  return <LazyEmojiPicker {...props} />;
}
