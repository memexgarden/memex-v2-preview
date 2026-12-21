import { TweetContentEntity } from '@app/common/features/page-interactions/types'

export type TweetStorageCacheItem = Omit<
    TweetContentEntity,
    'type' | 'tag_ids' | 'created_at' | 'updated_at'
>
