export type EmojiClickData = {
    emoji: string
    label?: string
}

export type EmojiPickerProps = {
    onEmojiClick?: (emojiData: EmojiClickData) => void
}
