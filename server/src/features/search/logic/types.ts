import type { NamedEntitySearchEvidence } from '@app/common/features/named-entities/search-evidence'
import type { NamedEntityKind } from '@app/common/features/named-entities/types'
import type { NamedEntityQueryMention } from '@app/common/features/named-entities/query'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { BackendLogicProps } from '../../core/logic/types'
import type {
    TypeSafeEvaluateOptions,
    TypeSafeEvaluation,
    TypeSafeQuestions,
} from '../../typesafe/services/types'

export type JevBillingContext = ReturnType<
    FunctionHandlerDeps['aiBillingWorkflow']['getRequestUserActionBillingContext']
>

export type JevSearchDeps = BackendLogicProps<
    never,
    'openRouter' | 'typeSafe'
> & {
    evaluateJev: <const Q extends TypeSafeQuestions>(
        options: TypeSafeEvaluateOptions<Q>,
        billingContext: JevBillingContext,
    ) => Promise<TypeSafeEvaluation<Q> & { source: 'openrouter' | 'typesafe' }>
}

export type QueryNamedEntityCandidate = {
    mentionKey: string
    namedEntityId: string
    canonicalName: string
    kind: NamedEntityKind
    matchedAlias: string
    matchMethod: 'exact' | 'prefix' | 'fuzzy'
    similarity: number
    description?: string
    disambiguationHint?: string
}

export type QueryNamedEntityAmbiguityCase = {
    mention: NamedEntityQueryMention
    candidates: QueryNamedEntityCandidate[]
}

export type QueryNamedEntityAmbiguityInput = {
    query: string
    cases: QueryNamedEntityAmbiguityCase[]
}

export type QueryNamedEntityAmbiguityDecision = {
    mentionKey: string
    namedEntityId?: string
    confidence?: number
}

type SearchRerankEvidenceChunk = {
    role: 'matched' | 'context'
    index: number
    type: string
    text: string
}

export type SearchRerankEvidenceSummary = {
    matchedSourceContentId: string
    evidenceScore?: number
    contributionScore?: number
    namedEntityEvidence?: NamedEntitySearchEvidence[]
    chunks: SearchRerankEvidenceChunk[]
}

export type SearchRerankCandidateSummary = {
    id: string
    type: string
    title?: string
    url?: string
    evidence: SearchRerankEvidenceSummary[]
    entitySearchableText?: string
    fallbackSearchableText?: string
}
