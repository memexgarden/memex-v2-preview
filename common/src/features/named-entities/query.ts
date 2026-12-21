import {
    normalizeNamedEntityText,
    type NamedEntityKind,
    type NamedEntityQueryMention,
    type NamedEntityQueryRole,
} from './types'

export type { NamedEntityQueryMention, NamedEntityQueryRole } from './types'

export const NAMED_ENTITY_QUERY_POLICY_VERSION = 'named-entity-query-v1'

export type NamedEntityQueryMatchMethod =
    | 'exact'
    | 'prefix'
    | 'fuzzy'
    | 'contextual'

export type ResolvedNamedEntityQueryEntity = {
    namedEntityId: string
    mentionKey: string
    text: string
    role: NamedEntityQueryRole
    confidence: number
    anchorKeys?: string[]
    matchMethod?: NamedEntityQueryMatchMethod
    canonicalName?: string
    kind?: NamedEntityKind
    certainty?: NamedEntityQueryMention['certainty']
}

/** Per-request identity evidence; never an authorization scope or hard filter. */
export type NamedEntityRetrievalPlan = {
    version: string
    entities: ResolvedNamedEntityQueryEntity[]
}

export function normalizeNamedEntityQueryMentions(
    value: unknown,
): NamedEntityQueryMention[] {
    if (!Array.isArray(value)) {
        return []
    }

    const mentions: NamedEntityQueryMention[] = []
    const seen = new Set<string>()
    const seenKeys = new Set<string>()
    for (const entry of value) {
        if (!entry || typeof entry !== 'object') {
            continue
        }
        const raw = entry as Record<string, unknown>
        const key = typeof raw.key === 'string' ? raw.key.trim() : ''
        const text = typeof raw.text === 'string' ? raw.text.trim() : ''
        const role = raw.role
        const certainty = raw.certainty
        if (
            !key ||
            !text ||
            (role !== 'subject' &&
                role !== 'reference' &&
                role !== 'excluded') ||
            (certainty !== 'likely' && certainty !== 'uncertain')
        ) {
            continue
        }
        const normalizedText = normalizeNamedEntityText(text)
        const identity = `${normalizedText}:${role}`
        if (!normalizedText || seen.has(identity) || seenKeys.has(key)) {
            continue
        }
        seen.add(identity)
        seenKeys.add(key)

        const kind = raw.kind
        const canonicalNameHint =
            typeof raw.canonicalNameHint === 'string'
                ? raw.canonicalNameHint.trim()
                : ''
        const anchorKeys = Array.isArray(raw.anchorKeys)
            ? Array.from(
                  new Set(
                      raw.anchorKeys
                          .filter(
                              (key): key is string => typeof key === 'string',
                          )
                          .map((key) => key.trim())
                          .filter(Boolean),
                  ),
              )
            : []
        mentions.push({
            key,
            text,
            role,
            certainty,
            ...(canonicalNameHint ? { canonicalNameHint } : {}),
            ...(kind === 'person' ||
            kind === 'organization' ||
            kind === 'location' ||
            kind === 'product' ||
            kind === 'event' ||
            kind === 'work' ||
            kind === 'other'
                ? { kind }
                : {}),
            ...(anchorKeys.length > 0 ? { anchorKeys } : {}),
        })
    }
    return mentions
}
