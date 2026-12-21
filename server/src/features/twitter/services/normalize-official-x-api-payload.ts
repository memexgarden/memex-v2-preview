type RawRecord = Record<string, unknown>

function asRecord(value: unknown): RawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as RawRecord)
        : null
}

function asRecordArray(value: unknown): RawRecord[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is RawRecord => asRecord(entry) != null)
        : []
}

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value : null
}

function asBoolean(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null
}

function buildOfficialXTweetNode(params: {
    tweet: RawRecord
    usersById: Map<string, RawRecord>
    mediaByKey: Map<string, RawRecord>
    tweetsById: Map<string, RawRecord>
}): RawRecord {
    const authorId = asString(params.tweet.author_id)
    const author = authorId ? params.usersById.get(authorId) : undefined
    const attachments = asRecord(params.tweet.attachments)
    const mediaKeys = Array.isArray(attachments?.media_keys)
        ? attachments.media_keys.filter(
              (value): value is string => typeof value === 'string',
          )
        : []
    const media = mediaKeys
        .map((mediaKey) => params.mediaByKey.get(mediaKey))
        .filter((entry): entry is RawRecord => entry != null)
        .map((entry) => ({
            type: entry.type === 'photo' ? 'photo' : 'video',
            media_url_https:
                asString(entry.url) ?? asString(entry.preview_image_url),
            ...(entry.type === 'photo'
                ? {}
                : {
                      video_info: {
                          duration_millis: entry.duration_ms,
                          variants: asRecordArray(entry.variants).map(
                              (variant) => ({
                                  ...variant,
                                  bitrate: variant.bit_rate,
                              }),
                          ),
                      },
                  }),
        }))
    const referencedTweets = asRecordArray(params.tweet.referenced_tweets)
    const quotedReference = referencedTweets.find(
        (reference) => reference.type === 'quoted',
    )
    const quotedTweetId = asString(quotedReference?.id)
    const quotedTweet = quotedTweetId
        ? params.tweetsById.get(quotedTweetId)
        : undefined
    const noteTweet = asRecord(params.tweet.note_tweet)
    const article = asRecord(params.tweet.article)
    const authorVerified = asBoolean(author?.verified)
    const authorVerifiedType = asString(author?.verified_type)
    const authorProfileImageUrl = asString(author?.profile_image_url)

    return {
        rest_id: asString(params.tweet.id),
        legacy: {
            full_text: asString(noteTweet?.text) ?? asString(params.tweet.text),
            created_at: asString(params.tweet.created_at),
            entities: asRecord(params.tweet.entities) ?? {},
            extended_entities: { media },
            ...(quotedTweetId ? { quoted_status_id_str: quotedTweetId } : {}),
        },
        core: {
            user_results: {
                result: {
                    rest_id: authorId,
                    ...(authorVerified != null
                        ? { is_blue_verified: authorVerified }
                        : {}),
                    legacy: {
                        ...(authorProfileImageUrl
                            ? {
                                  profile_image_url_https:
                                      authorProfileImageUrl,
                              }
                            : {}),
                        ...(authorVerified != null
                            ? { verified: authorVerified }
                            : {}),
                    },
                    ...(authorVerified != null || authorVerifiedType
                        ? {
                              verification: {
                                  ...(authorVerified != null
                                      ? { verified: authorVerified }
                                      : {}),
                                  ...(authorVerifiedType
                                      ? { verified_type: authorVerifiedType }
                                      : {}),
                              },
                          }
                        : {}),
                    core: {
                        name: asString(author?.name),
                        screen_name: asString(author?.username),
                    },
                },
            },
        },
        ...(noteTweet
            ? {
                  note_tweet: {
                      note_tweet_results: {
                          result: {
                              ...noteTweet,
                              entity_set: asRecord(noteTweet.entities) ?? {},
                          },
                      },
                  },
              }
            : {}),
        ...(article ? { article: { article_result: article } } : {}),
        ...(quotedTweet
            ? {
                  quoted_status_result: {
                      result: buildOfficialXTweetNode({
                          ...params,
                          tweet: quotedTweet,
                      }),
                  },
              }
            : {}),
    }
}

export function normalizeOfficialXApiTweetPayload(
    payload: unknown,
    expectedTweetId: string,
): unknown {
    const response = asRecord(payload)
    const tweet = asRecord(response?.data)
    if (!tweet || asString(tweet.id) !== expectedTweetId) {
        throw new Error('Official X API response missing requested post data')
    }

    const includes = asRecord(response?.includes)
    const users = asRecordArray(includes?.users)
    const media = asRecordArray(includes?.media)
    const tweets = asRecordArray(includes?.tweets)

    return {
        data: {
            tweetResult: {
                result: buildOfficialXTweetNode({
                    tweet,
                    usersById: new Map(
                        users.flatMap((user) => {
                            const id = asString(user.id)
                            return id ? [[id, user] as const] : []
                        }),
                    ),
                    mediaByKey: new Map(
                        media.flatMap((entry) => {
                            const key = asString(entry.media_key)
                            return key ? [[key, entry] as const] : []
                        }),
                    ),
                    tweetsById: new Map(
                        tweets.flatMap((entry) => {
                            const id = asString(entry.id)
                            return id ? [[id, entry] as const] : []
                        }),
                    ),
                }),
            },
        },
    }
}
