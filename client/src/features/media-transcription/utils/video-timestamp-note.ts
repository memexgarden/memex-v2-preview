import type {
    ContentEntity,
    MediaRangeSelectorEntity,
} from '@app/common/features/page-interactions/types'
import { mapUserTimedSelectorContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'

/** Builds the unsaved `media_range` selector a timestamp note references. */
export async function buildVideoTimestampSelector(params: {
    target: Pick<ContentEntity, 'id' | 'external_id'>
    externalId: string
    startTime: number
    color: number
}): Promise<MediaRangeSelectorEntity & { unsaved: true }> {
    const startTime = Math.floor(params.startTime)
    const now = Date.now()
    return {
        id: await mapUserTimedSelectorContentIdDeterministic({
            externalId: params.externalId,
            selectorType: 'media_range',
            startTime,
        }),
        type: 'selector',
        selector_type: 'media_range',
        target_id: params.target.id,
        external_id: params.externalId,
        start_time: startTime,
        color: params.color,
        text: '',
        created_at: now,
        updated_at: now,
        unsaved: true,
    }
}
