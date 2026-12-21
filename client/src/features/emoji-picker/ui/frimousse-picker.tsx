import { focusOnMount } from '@/features/core/ui/focus-on-mount'
import {
    EMOJI_PICKER_COLUMNS,
    EmojiPicker,
    EmojiPickerHeader,
    EmojiPickerSearch,
    EmojiPickerSkinTone,
    EmojiPickerViewport,
    EmojiPickerLoading,
    EmojiPickerEmpty,
    EmojiPickerList,
} from '@/features/core/ui/components/emoji-picker'

import { getEmojiDataBaseUrl } from './emojibase-url'
import type { EmojiClickData, EmojiPickerProps } from './types'

export default function FrimoussePicker(props: EmojiPickerProps) {
    const handleEmojiSelect = (emojiData: EmojiClickData) => {
        props.onEmojiClick?.(emojiData)
    }

    return (
        <EmojiPicker
            columns={EMOJI_PICKER_COLUMNS}
            emojibaseUrl={getEmojiDataBaseUrl()}
            onEmojiSelect={handleEmojiSelect}
        >
            <EmojiPickerHeader>
                <EmojiPickerSearch
                    ref={focusOnMount}
                    aria-label="Search emoji"
                    placeholder="Search"
                />
                <EmojiPickerSkinTone aria-label="Change skin tone" />
            </EmojiPickerHeader>
            <EmojiPickerViewport className="h-72">
                <EmojiPickerLoading />
                <EmojiPickerEmpty>No emoji found.</EmojiPickerEmpty>
                <EmojiPickerList />
            </EmojiPickerViewport>
        </EmojiPicker>
    )
}
