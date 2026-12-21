type RawRecord = Record<string, unknown>

function asRecord(value: unknown): RawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as RawRecord)
        : null
}

function asNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function asIdentifier(value: unknown): string | undefined {
    return (
        asNonEmptyString(value) ??
        (typeof value === 'number' && Number.isFinite(value)
            ? String(value)
            : undefined)
    )
}

function unwrapTwttrApiTweetResult(result: unknown): RawRecord | null {
    const visited = new Set<RawRecord>()
    let current = asRecord(result)

    while (current && !visited.has(current)) {
        visited.add(current)

        if (asRecord(current.legacy)) {
            return current
        }

        const nestedTweet = asRecord(current.tweet)
        if (nestedTweet) {
            current = nestedTweet
            continue
        }

        const nestedTweetResult = asRecord(
            asRecord(current.tweet_results)?.result,
        )
        if (nestedTweetResult) {
            current = nestedTweetResult
            continue
        }

        const nestedResult = asRecord(current.result)
        if (nestedResult) {
            current = nestedResult
            continue
        }

        break
    }

    return null
}

function getTwttrApiTweetResult(payload: unknown): RawRecord {
    const result = asRecord(
        asRecord(asRecord(payload)?.data)?.tweet_result,
    )?.result
    const tweet = unwrapTwttrApiTweetResult(result)

    if (!tweet) {
        throw new Error('TwttrAPI tweet response is missing the tweet record')
    }

    return tweet
}

function normalizeUser(user: RawRecord): RawRecord {
    const id = asIdentifier(user.id_str) ?? asIdentifier(user.id)
    const name = asNonEmptyString(user.name)
    const handle =
        asNonEmptyString(user.screen_name) ?? asNonEmptyString(user.username)

    if (!id || !name || !handle) {
        throw new Error(
            'TwttrAPI user response is missing required profile fields',
        )
    }

    const profileImageUrl =
        asNonEmptyString(user.profile_image_url_https) ??
        asNonEmptyString(user.profile_image_url)

    return {
        rest_id: id,
        core: {
            name,
            screen_name: handle,
        },
        legacy: {
            ...user,
            screen_name: handle,
            ...(profileImageUrl
                ? { profile_image_url_https: profileImageUrl }
                : {}),
        },
        ...(profileImageUrl ? { avatar: { image_url: profileImageUrl } } : {}),
    }
}

export function normalizeTwttrApiTweetPayload(payload: unknown): unknown {
    const tweet = getTwttrApiTweetResult(payload)
    const core = asRecord(tweet.core)
    const userResult =
        asRecord(core?.user_results) ?? asRecord(core?.user_result)
    const author = asRecord(userResult?.result) ?? userResult
    const authorCore = asRecord(author?.core)
    const authorLegacy = asRecord(author?.legacy)

    const authorName =
        asNonEmptyString(authorCore?.name) ??
        asNonEmptyString(authorLegacy?.name) ??
        asNonEmptyString(author?.name)
    const authorHandle =
        asNonEmptyString(authorCore?.screen_name) ??
        asNonEmptyString(authorLegacy?.screen_name) ??
        asNonEmptyString(author?.screen_name) ??
        asNonEmptyString(author?.username)
    if (!core || !userResult || !author || !authorName || !authorHandle) {
        throw new Error('TwttrAPI tweet response is missing the tweet author')
    }

    return {
        result: {
            tweetResult: {
                result: {
                    ...tweet,
                    core: {
                        ...core,
                        user_results: {
                            ...userResult,
                            result: {
                                ...author,
                                core: {
                                    ...authorCore,
                                    name: authorName,
                                    screen_name: authorHandle,
                                },
                            },
                        },
                    },
                },
            },
        },
    }
}

export function normalizeTwttrApiUserPayload(payload: unknown): unknown {
    const user = asRecord(payload)
    if (!user) {
        throw new Error('TwttrAPI user response is missing the user record')
    }

    return {
        result: {
            data: {
                user: {
                    result: normalizeUser(user),
                },
            },
        },
    }
}
