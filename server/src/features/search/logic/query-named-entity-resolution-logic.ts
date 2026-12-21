import { normalizeNamedEntityText } from '@app/common/features/named-entities/types'
import {
    NAMED_ENTITY_QUERY_POLICY_VERSION,
    normalizeNamedEntityQueryMentions,
    type NamedEntityQueryMention,
    type NamedEntityRetrievalPlan,
    type ResolvedNamedEntityQueryEntity,
} from '@app/common/features/named-entities/query'
import type { SearchAnchorGroup } from '@app/common/features/search/utils'

import type {
    QueryNamedEntityAmbiguityCase,
    QueryNamedEntityAmbiguityDecision,
    QueryNamedEntityAmbiguityInput,
    QueryNamedEntityCandidate,
} from './types'

export type QueryNamedEntityResolutionDependencies = {
    findCandidates(
        mentions: NamedEntityQueryMention[],
    ): Promise<QueryNamedEntityCandidate[]>
    resolveAmbiguities?(
        input: QueryNamedEntityAmbiguityInput,
    ): Promise<QueryNamedEntityAmbiguityDecision[]>
}

export type QueryNamedEntityResolutionResult = {
    plan: NamedEntityRetrievalPlan
    mentions: NamedEntityQueryMention[]
    resolutions: Array<{
        mentionKey: string
        status: 'resolved' | 'unresolved' | 'excluded'
        reason?: string
        candidateCount: number
    }>
    durationMs: number
}

const MAX_LOOKUP_MENTIONS = 128
const MAX_ALIAS_WORDS = 6
const MIN_CONTEXTUAL_CONFIDENCE = 0.85
// Exact spelling alone cannot resolve these common nouns to their brand senses.
const CONTEXT_DEPENDENT_ALIAS_WORDS = new Set([
    'apple',
    'amazon',
    'shell',
    'target',
    'orange',
    'gap',
    'meta',
    'notion',
    'signal',
    'medium',
])

function getMentionRole(
    query: string,
    start: number,
): NamedEntityQueryMention['role'] {
    const precedingText = query.slice(0, start)
    const clause = precedingText.split(/[.!?;]|\bbut\b/iu).at(-1) ?? ''
    if (
        /\b(?:exclude|excluding|except|without|not)\s+(?:(?!\bonly\b).)*$/iu.test(
            clause,
        )
    ) {
        return 'excluded'
    }
    if (
        /\b(?:alternatives?\s+to|instead\s+of|unlike)\s+$/iu.test(precedingText)
    ) {
        return 'reference'
    }
    return 'subject'
}

function findAnchorKeys(
    text: string,
    anchors: SearchAnchorGroup[],
    query: string,
): string[] {
    const normalized = normalizeNamedEntityText(text)
    const quotedPhrases = Array.from(query.matchAll(/["“]([^"”]+)["”]/gu))
    if (
        quotedPhrases.some((match) =>
            normalizeNamedEntityText(match[1]).includes(normalized),
        )
    ) {
        return []
    }
    return anchors
        .filter(
            (anchor) =>
                anchor.exactTerms.length > 0 &&
                anchor.exactTerms.every(
                    (term) => normalizeNamedEntityText(term) === normalized,
                ),
        )
        .map((anchor) => anchor.key)
}

function createLookupMentions(
    query: string,
    anchors: SearchAnchorGroup[],
): NamedEntityQueryMention[] {
    const tokens = Array.from(
        query.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’.&@#/+_-]*/gu),
    )
    const mentions: NamedEntityQueryMention[] = []
    const seen = new Set<string>()
    for (
        let size = Math.min(MAX_ALIAS_WORDS, tokens.length);
        size > 0;
        size--
    ) {
        for (let start = 0; start + size <= tokens.length; start++) {
            const first = tokens[start]
            const last = tokens[start + size - 1]
            const offset = first.index ?? 0
            const text = query.slice(offset, (last.index ?? 0) + last[0].length)
            const normalized = normalizeNamedEntityText(text)
            const role = getMentionRole(query, offset)
            const identity = `${normalized}:${role}`
            if (!normalized || seen.has(identity)) {
                continue
            }
            seen.add(identity)
            mentions.push({
                key: `query-entity-${offset}-${text.length}`,
                text,
                certainty: 'uncertain',
                role,
                anchorKeys: findAnchorKeys(text, anchors, query),
            })
            if (mentions.length >= MAX_LOOKUP_MENTIONS) {
                return mentions
            }
        }
    }
    return mentions
}

function hasDistinctiveExactIdentity(
    mention: NamedEntityQueryMention,
    candidate: QueryNamedEntityCandidate,
    extracted: boolean,
): boolean {
    const normalized = normalizeNamedEntityText(mention.text)
    if (
        candidate.matchMethod !== 'exact' ||
        normalizeNamedEntityText(candidate.matchedAlias) !== normalized ||
        CONTEXT_DEPENDENT_ALIAS_WORDS.has(normalized) ||
        (mention.kind != null && mention.kind !== candidate.kind)
    ) {
        return false
    }
    if (extracted) {
        return mention.certainty === 'likely'
    }
    const isAcronym = /^[\p{Lu}\d][\p{Lu}\d.&/+_-]+$/u.test(mention.text)
    const isCanonicalAcronym =
        normalizeNamedEntityText(candidate.canonicalName) === normalized &&
        /^[\p{Lu}\d][\p{Lu}\d.&/+_-]+$/u.test(candidate.canonicalName) &&
        (candidate.canonicalName.match(/\p{Lu}/gu)?.length ?? 0) >= 3
    const hasDistinctiveQualifier = /\p{L}.*\d|\d.*\p{L}/u.test(mention.text)
    const isCanonicalSpelling =
        mention.text === candidate.canonicalName && /\p{Lu}/u.test(mention.text)
    return (
        isAcronym ||
        isCanonicalAcronym ||
        hasDistinctiveQualifier ||
        isCanonicalSpelling
    )
}

function preservesIdentityNumbers(
    mention: NamedEntityQueryMention,
    candidate: QueryNamedEntityCandidate,
): boolean {
    const numbers = mention.text.match(/\d+(?:[.-]\d+)*/gu) ?? []
    const candidateNumbers = new Set(
        `${candidate.canonicalName} ${candidate.matchedAlias}`.match(
            /\d+(?:[.-]\d+)*/gu,
        ) ?? [],
    )
    return numbers.every((number) => candidateNumbers.has(number))
}

/** Read-only query identity decisions; all candidate access is scope-aware storage. */
export class QueryNamedEntityResolutionLogic {
    constructor(
        private readonly deps: QueryNamedEntityResolutionDependencies,
    ) {}

    async resolve(input: {
        query: string
        mentions?: NamedEntityQueryMention[]
        allowModelResolution: boolean
        anchorGroups?: SearchAnchorGroup[]
    }): Promise<QueryNamedEntityResolutionResult> {
        const startedAt = Date.now()
        const extracted = input.mentions !== undefined
        const mentions = extracted
            ? normalizeNamedEntityQueryMentions(input.mentions)
            : createLookupMentions(input.query, input.anchorGroups ?? [])
        for (const mention of mentions) {
            mention.anchorKeys = findAnchorKeys(
                mention.text,
                input.anchorGroups ?? [],
                input.query,
            )
        }
        const result: QueryNamedEntityResolutionResult = {
            plan: { version: NAMED_ENTITY_QUERY_POLICY_VERSION, entities: [] },
            mentions,
            resolutions: [],
            durationMs: 0,
        }
        const activeMentions = mentions.filter(
            (mention) => mention.role !== 'excluded',
        )
        const candidates =
            activeMentions.length > 0
                ? await this.deps.findCandidates(activeMentions)
                : []
        const ambiguityCases: QueryNamedEntityAmbiguityCase[] = []
        for (const mention of mentions) {
            if (mention.role === 'excluded') {
                result.resolutions.push({
                    mentionKey: mention.key,
                    status: 'excluded',
                    candidateCount: 0,
                })
                continue
            }
            const unique = new Map<string, QueryNamedEntityCandidate>()
            for (const candidate of candidates) {
                if (
                    candidate.mentionKey !== mention.key ||
                    !preservesIdentityNumbers(mention, candidate)
                ) {
                    continue
                }
                const offset = extracted
                    ? -1
                    : Number(mention.key.split('-')[2])
                if (
                    !extracted &&
                    candidate.kind === 'product' &&
                    /^\s+(?:v(?:ersion)?\s*)?\d/iu.test(
                        input.query.slice(offset + mention.text.length),
                    )
                ) {
                    continue
                }
                const existing = unique.get(candidate.namedEntityId)
                if (
                    !existing ||
                    (candidate.matchMethod === 'exact' &&
                        existing.matchMethod !== 'exact') ||
                    (candidate.matchMethod === existing.matchMethod &&
                        candidate.similarity > existing.similarity)
                ) {
                    unique.set(candidate.namedEntityId, candidate)
                }
            }
            const matching = [...unique.values()]
            const exact = matching.filter(
                (candidate) =>
                    candidate.matchMethod === 'exact' &&
                    normalizeNamedEntityText(candidate.matchedAlias) ===
                        normalizeNamedEntityText(mention.text),
            )
            if (
                exact.length === 1 &&
                hasDistinctiveExactIdentity(mention, exact[0], extracted)
            ) {
                this.addResolved(
                    result,
                    mention,
                    exact[0],
                    0.98,
                    matching.length,
                )
            } else if (matching.length > 0) {
                ambiguityCases.push({ mention, candidates: matching })
            } else {
                result.resolutions.push({
                    mentionKey: mention.key,
                    status: 'unresolved',
                    reason: 'no_accessible_candidate',
                    candidateCount: 0,
                })
            }
        }

        const decisions =
            input.allowModelResolution &&
            this.deps.resolveAmbiguities &&
            ambiguityCases.length > 0
                ? await this.deps.resolveAmbiguities({
                      query: input.query,
                      cases: ambiguityCases,
                  })
                : []
        for (const { mention, candidates: matching } of ambiguityCases) {
            const decision = decisions.find(
                (entry) => entry.mentionKey === mention.key,
            )
            const selected = matching.find(
                (candidate) =>
                    candidate.namedEntityId === decision?.namedEntityId,
            )
            if (
                selected &&
                typeof decision?.confidence === 'number' &&
                Number.isFinite(decision.confidence) &&
                decision.confidence >= MIN_CONTEXTUAL_CONFIDENCE &&
                decision.confidence <= 1
            ) {
                this.addResolved(
                    result,
                    mention,
                    selected,
                    decision.confidence,
                    matching.length,
                    'contextual',
                )
            } else {
                result.resolutions.push({
                    mentionKey: mention.key,
                    status: 'unresolved',
                    reason: 'insufficient_identity_context',
                    candidateCount: matching.length,
                })
            }
        }
        // Longest resolved aliases own their identity; overlapping name fragments
        // cannot introduce sibling identities or extra votes for the same name.
        if (!extracted) {
            result.plan.entities = result.plan.entities.filter((entity) => {
                const offset = Number(entity.mentionKey.split('-')[2])
                return !result.plan.entities.some((other) => {
                    const otherOffset = Number(other.mentionKey.split('-')[2])
                    return (
                        other.text.length > entity.text.length &&
                        otherOffset <= offset &&
                        otherOffset + other.text.length >=
                            offset + entity.text.length
                    )
                })
            })
            const retained = new Set(
                result.plan.entities.map((entity) => entity.mentionKey),
            )
            for (const resolution of result.resolutions) {
                if (
                    resolution.status === 'resolved' &&
                    !retained.has(resolution.mentionKey)
                ) {
                    resolution.status = 'unresolved'
                    resolution.reason = 'covered_by_complete_name'
                }
            }
        }
        result.durationMs = Date.now() - startedAt
        return result
    }

    private addResolved(
        result: QueryNamedEntityResolutionResult,
        mention: NamedEntityQueryMention,
        candidate: QueryNamedEntityCandidate,
        confidence: number,
        candidateCount: number,
        matchMethod: ResolvedNamedEntityQueryEntity['matchMethod'] = candidate.matchMethod,
    ): void {
        result.plan.entities.push({
            namedEntityId: candidate.namedEntityId,
            mentionKey: mention.key,
            text: mention.text,
            role: mention.role,
            confidence,
            anchorKeys: mention.anchorKeys,
            matchMethod,
            canonicalName: candidate.canonicalName,
            kind: candidate.kind,
            certainty: mention.certainty,
        })
        result.resolutions.push({
            mentionKey: mention.key,
            status: 'resolved',
            candidateCount,
        })
    }
}
