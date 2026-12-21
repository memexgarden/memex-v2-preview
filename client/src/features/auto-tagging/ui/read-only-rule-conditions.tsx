import type { FC } from 'react'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import type { TagEntity } from '@app/common/features/page-interactions/types'

export const ReadOnlyTagList: FC<{
    tags: TagEntity[]
    selectedTagIds: string[]
}> = ({ tags, selectedTagIds }) => (
    <div
        data-feature-part={'TagSelectorRoot'}
        className="flex min-w-0 flex-col gap-2"
    >
        <TagPickerPillList
            tags={selectedTagIds
                .map((tagId) => tags.find((tag) => tag.id === tagId))
                .filter((tag): tag is TagEntity => tag != null)}
            showTrigger={false}
            isDisabled
        />
    </div>
)
