import type { CommonDatabase } from '@app/common/storage/database-client-types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { TwitterBotMentionIntent, TwitterBotMentionRow } from '../types'

import type {
    MentionInsert,
    MentionUpdate,
    TwitterBotStorageInterface,
    TwitterBotMentionReceiptRow,
    TwitterBotPlaceholderLibraryRow,
    TwitterBotContentTagRow,
    TwitterBotTagRow,
    TwitterBotMentionOwnershipRow,
    TwitterBotContentEntityRow,
    TwitterBotYoutubeContentEntityRow,
    TwitterBotProfileContentEntityRow,
} from './types'

const MENTION_SELECT =
    'id, tweet_id, created_at, updated_at, mention_text, in_reply_to_tweet_id, twitter_user_id, twitter_handle, target_user_library_id, reply_user_library_id, user_id, intent, status, reply_thread_tweet_ids, failure_reason'

function mapMentionRow(
    row: CommonDatabase['public']['Tables']['twitter_bot_mentions']['Row'],
): TwitterBotMentionRow {
    return {
        ...row,
        intent: row.intent as TwitterBotMentionIntent | null,
        status: row.status as TwitterBotMentionRow['status'],
        reply_thread_tweet_ids: Array.isArray(row.reply_thread_tweet_ids)
            ? row.reply_thread_tweet_ids.filter(
                  (entry: unknown): entry is string =>
                      typeof entry === 'string' && entry.trim().length > 0,
              )
            : [],
    }
}

export class TwitterBotStorage implements TwitterBotStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async loadMentionReceipt(
        tweetId: string,
    ): Promise<TwitterBotMentionReceiptRow | null> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .select(
                'id, mention_text, in_reply_to_tweet_id, twitter_user_id, twitter_handle',
            )
            .eq('tweet_id', tweetId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async upsertMentionReceipt(
        input: MentionInsert,
        options: { ignoreDuplicates: boolean },
    ): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .upsert(input, {
                onConflict: 'tweet_id',
                ignoreDuplicates: options.ignoreDuplicates,
            })
        if (error) {
            throw error
        }
    }

    async updateMentionReceipt(
        mentionId: string,
        updates: MentionUpdate,
    ): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .update(updates)
            .eq('id', mentionId)
        if (error) {
            throw error
        }
    }

    async loadMention(tweetId: string): Promise<TwitterBotMentionRow | null> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .select(MENTION_SELECT)
            .eq('tweet_id', tweetId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data ? mapMentionRow(data) : null
    }

    async updateMention(
        mentionId: string,
        updates: MentionUpdate,
    ): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .update(updates)
            .eq('id', mentionId)
        if (error) {
            throw error
        }
    }

    async upsertMention(
        input: MentionInsert,
        options?: { ignoreDuplicates?: boolean },
    ): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .upsert(input, {
                onConflict: 'tweet_id',
                ...(options?.ignoreDuplicates
                    ? { ignoreDuplicates: true }
                    : {}),
            })
        if (error) {
            throw error
        }
    }

    async claimMentionForProcessing(
        tweetId: string,
    ): Promise<TwitterBotMentionRow | null> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .update({ status: 'processing', failure_reason: null })
            .eq('tweet_id', tweetId)
            .eq('status', 'received')
            .select(MENTION_SELECT)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data ? mapMentionRow(data) : null
    }

    async resetMentionForProcessing(params: {
        mentionId: string
        updatedAt: string
    }): Promise<TwitterBotMentionRow | null> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .update({ status: 'received', failure_reason: null })
            .eq('id', params.mentionId)
            .eq('status', 'processing')
            .eq('updated_at', params.updatedAt)
            .select(MENTION_SELECT)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data ? mapMentionRow(data) : null
    }

    async markMentionDispatchFailed(
        tweetId: string,
        reason: string,
    ): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .update({ status: 'failed', failure_reason: reason })
            .eq('tweet_id', tweetId)
            .eq('status', 'received')
        if (error) {
            throw error
        }
    }

    async listPlaceholderLibraryEntries(
        userId: string,
    ): Promise<TwitterBotPlaceholderLibraryRow[]> {
        const { data, error } = await this.db
            .from('user_content_entities')
            .select('id, content_id, created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: true })
        if (error) {
            throw error
        }
        return data ?? []
    }

    async findUserLibraryEntry(params: {
        userId: string
        contentEntityId?: string
        libraryId?: string
    }): Promise<{ id: string } | null> {
        let query = this.db
            .from('user_content_entities')
            .select('id')
            .eq('user_id', params.userId)
        if (params.contentEntityId) {
            query = query.eq('content_id', params.contentEntityId)
        }
        if (params.libraryId) {
            query = query.eq('id', params.libraryId)
        }
        const { data, error } = await query.maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async listPlaceholderContentTags(
        userId: string,
        contentEntityIds: string[],
    ): Promise<TwitterBotContentTagRow[]> {
        const { data, error } = await this.db
            .from('user_content_entity_tags')
            .select('content_entity_id, tag_id')
            .eq('user_id', userId)
            .in('content_entity_id', contentEntityIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async listPlaceholderTags(
        userId: string,
        tagIds: string[],
    ): Promise<TwitterBotTagRow[]> {
        const { data, error } = await this.db
            .from('user_tags')
            .select('id, name, special_type')
            .eq('user_id', userId)
            .in('id', tagIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async findUserTag(params: {
        userId: string
        name: string
        specialType: string | null
    }): Promise<{ id: string } | null> {
        let query = this.db
            .from('user_tags')
            .select('id')
            .eq('user_id', params.userId)
        query = params.specialType
            ? query.eq('special_type', params.specialType)
            : query.eq('name', params.name).is('special_type', null)
        const { data, error } = await query.maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async transferTagToUser(params: {
        tagId: string
        currentUserId: string
        nextUserId: string
    }): Promise<void> {
        const { error } = await this.db
            .from('user_tags')
            .update({ user_id: params.nextUserId })
            .eq('id', params.tagId)
            .eq('user_id', params.currentUserId)
        if (error) {
            throw error
        }
    }

    async upsertContentEntityTags(
        input: Array<
            Pick<
                CommonDatabase['public']['Tables']['user_content_entity_tags']['Insert'],
                'user_library_id' | 'user_id' | 'content_entity_id' | 'tag_id'
            >
        >,
    ): Promise<void> {
        const { error } = await this.db
            .from('user_content_entity_tags')
            .upsert(input, { onConflict: 'user_library_id,tag_id' })
        if (error) {
            throw error
        }
    }

    async listMentionsByUser(
        userId: string,
    ): Promise<TwitterBotMentionOwnershipRow[]> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .select('id, target_user_library_id, reply_user_library_id')
            .eq('user_id', userId)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async updateMentionOwnership(params: {
        mentionId: string
        userId: string
        targetUserLibraryId: string | null
        replyUserLibraryId: string | null
    }): Promise<void> {
        const { error } = await this.db
            .from('twitter_bot_mentions')
            .update({
                user_id: params.userId,
                target_user_library_id: params.targetUserLibraryId,
                reply_user_library_id: params.replyUserLibraryId,
            })
            .eq('id', params.mentionId)
        if (error) {
            throw error
        }
    }

    async loadTweetContentEntity(
        contentEntityId: string,
    ): Promise<Pick<
        TwitterBotContentEntityRow,
        'id' | 'metadata' | 'lifecycle_status'
    > | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, metadata, lifecycle_status')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async findTweetContentEntityId(tweetId: string): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .eq('type', 'twitter')
            .eq('external_id', tweetId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.id ?? null
    }

    async loadYoutubeContentEntity(
        contentEntityId: string,
    ): Promise<TwitterBotYoutubeContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, external_id, metadata, type')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async findYoutubeContentEntity(
        youtubeVideoId: string,
    ): Promise<TwitterBotYoutubeContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, external_id, metadata, type')
            .eq('type', 'youtube')
            .eq('external_id', youtubeVideoId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async findTwitterProfileContentEntity(
        twitterHandle: string,
    ): Promise<TwitterBotProfileContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, external_id, created_at, updated_at, metadata')
            .eq('type', 'twitterProfile')
            .eq('external_id', twitterHandle)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }
}
