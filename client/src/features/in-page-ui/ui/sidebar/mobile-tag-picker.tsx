import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { TagPicker } from '@/features/tag-picker/ui'

interface MobileTagPickerProps {
    contentEntityId: ContentEntity['id'] | undefined
    includeBottomSafeArea: boolean
    onClose: () => void
}

export function MobileTagPicker(props: MobileTagPickerProps) {
    const { globalLogic } = useUIContext()
    const { contentEntityId } = props
    return (
        <TagPicker
            noPopout
            fullscreen
            hideFullscreenHeader
            fullscreenHeaderMode="rightClose"
            includeBottomSafeArea={props.includeBottomSafeArea}
            contentIds={contentEntityId ? [contentEntityId] : []}
            onEscape={props.onClose}
            onSelect={(tag) =>
                globalLogic.plugins.tags.addTagForContentEntity({
                    contentId: contentEntityId as ContentEntity['id'],
                    tagId: tag.id,
                })
            }
        />
    )
}
