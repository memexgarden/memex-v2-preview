import type { ContentEnrichmentTiming } from '../types'
import type {
    SpeakerIdentityCandidate,
    SpeakerIdsMap,
    VideoTranscriptMap,
} from '@app/common/features/page-interactions/types'
import { jsonrepair } from 'jsonrepair'
import {
    getLocalizedTranscriptLanguageKeys,
    normalizeLocalizedTranscriptMap,
    selectPreferredLanguageKey,
} from '@app/common/features/youtube/utils/localized-metadata'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { BackendServicesModules } from '../../../services/types'

type SpeakerIdentificationDeps = Pick<
    FunctionHandlerDeps,
    'aiRuntimeWorkflow'
> & {
    contentEnrichmentTiming: ContentEnrichmentTiming
    userId?: string | null
    services: Pick<
        BackendServicesModules,
        'backendSentry' | 'logger' | 'openRouter' | 'providerRuntime'
    >
}

class SpeakerIdentificationJsonParseError extends Error {
    constructor(params: {
        stage: string
        attempts: number
        parseError?: string
        responseContent: string
    }) {
        super(
            `Speaker identification ${params.stage} returned invalid JSON after ${params.attempts} attempts${
                params.parseError ? `: ${params.parseError}` : ''
            }`,
        )
        this.name = 'SpeakerIdentificationJsonParseError'
    }
}

export type SpeakerContextInput = {
    contentType: 'twitter' | 'reddit' | 'facebook' | 'youtube'
    title?: string | null
    text?: string | null
    description?: string | null
    authorName?: string | null
    authorHandle?: string | null
    mentionedProfiles?: Array<{
        name?: string | null
        handle?: string | null
    }>
}

const MAX_CONTEXT_CHARS = 5000
const MAX_EXCERPT_CHARS = 3000
const SPEAKER_JSON_MAX_ATTEMPTS = 2

function logSpeakerIdentificationTiming(
    logger: BackendServicesModules['logger'],
    enabled: boolean,
    message: string,
    details: Record<string, unknown>,
): void {
    if (!enabled) {
        return
    }

    logger.warn('[speaker-identification-timing]', { ...details, message })
}

function trimText(value: string | null | undefined): string {
    return value?.trim() ?? ''
}

function stripCodeFence(value: string): string {
    const trimmed = value.trim()
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
    return match?.[1]?.trim() ?? trimmed
}

function extractJsonObject(value: string): string | null {
    const start = value.indexOf('{')
    const end = value.lastIndexOf('}')
    if (start === -1 || end === -1 || end <= start) {
        return null
    }

    return value.slice(start, end + 1)
}

function parseJsonObject(value: string): Record<string, unknown> | null {
    const normalized = stripCodeFence(value)
    const candidates = [
        normalized,
        extractJsonObject(normalized),
        extractJsonObject(value),
    ].filter((candidate): candidate is string => Boolean(candidate))

    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate) as unknown
            if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
            ) {
                return parsed as Record<string, unknown>
            }
        } catch {
            try {
                const repaired = jsonrepair(candidate)
                const parsed = JSON.parse(repaired) as unknown
                if (
                    parsed &&
                    typeof parsed === 'object' &&
                    !Array.isArray(parsed)
                ) {
                    return parsed as Record<string, unknown>
                }
            } catch {
                // Try the next candidate form.
            }
        }
    }

    return null
}

function getJsonParseError(value: string): string | undefined {
    const normalized = stripCodeFence(value)
    const candidate = extractJsonObject(normalized) ?? normalized
    try {
        JSON.parse(candidate)
        return undefined
    } catch (error) {
        try {
            JSON.parse(jsonrepair(candidate))
            return undefined
        } catch (repairError) {
            return repairError instanceof Error
                ? repairError.message
                : error instanceof Error
                  ? error.message
                  : String(repairError)
        }
    }
}

function buildJsonRetryMessage(params: {
    stage: string
    responseContent: string
    parseError?: string
}): string {
    return [
        `Your previous ${params.stage} response was not parseable JSON.`,
        params.parseError ? `JSON parse error: ${params.parseError}` : null,
        'Retry now with exactly one valid JSON object.',
        'Do not include markdown, code fences, commentary, corrections, analysis, or text outside the JSON object.',
        'Escape all string content correctly.',
        '',
        'Previous invalid response:',
        params.responseContent.slice(0, 8000),
    ]
        .filter((part): part is string => Boolean(part))
        .join('\n')
}

function normalizeConfidence(
    value: unknown,
): 'high' | 'medium' | 'low' | undefined {
    return value === 'high' || value === 'medium' || value === 'low'
        ? value
        : undefined
}

function normalizeCandidate(value: unknown): SpeakerIdentityCandidate | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const socialHandles = Array.isArray(record.social_handles)
        ? record.social_handles
              .map((handle) => {
                  if (
                      !handle ||
                      typeof handle !== 'object' ||
                      Array.isArray(handle)
                  ) {
                      return null
                  }
                  const handleRecord = handle as Record<string, unknown>
                  const normalizedHandle = trimText(
                      typeof handleRecord.handle === 'string'
                          ? handleRecord.handle
                          : null,
                  )
                  if (!normalizedHandle) {
                      return null
                  }
                  return {
                      handle: normalizedHandle,
                      ...(typeof handleRecord.platform === 'string' &&
                      handleRecord.platform.trim()
                          ? { platform: handleRecord.platform.trim() }
                          : {}),
                      ...(typeof handleRecord.url === 'string' &&
                      handleRecord.url.trim()
                          ? { url: handleRecord.url.trim() }
                          : {}),
                  }
              })
              .filter((handle): handle is NonNullable<typeof handle> =>
                  Boolean(handle),
              )
        : undefined

    const candidate: SpeakerIdentityCandidate = {
        ...(typeof record.name === 'string' && record.name.trim()
            ? { name: record.name.trim() }
            : {}),
        ...(socialHandles?.length ? { social_handles: socialHandles } : {}),
        ...(typeof record.organization === 'string' &&
        record.organization.trim()
            ? { organization: record.organization.trim() }
            : {}),
        ...(typeof record.background === 'string' && record.background.trim()
            ? { background: record.background.trim() }
            : {}),
        ...(normalizeConfidence(record.confidence)
            ? { confidence: normalizeConfidence(record.confidence) }
            : {}),
        ...(typeof record.evidence === 'string' && record.evidence.trim()
            ? { evidence: record.evidence.trim() }
            : {}),
        ...(typeof record.rationale === 'string' && record.rationale.trim()
            ? { rationale: record.rationale.trim() }
            : {}),
    }

    return Object.keys(candidate).length > 0 ? candidate : null
}

function parseCandidates(value: unknown): SpeakerIdentityCandidate[] {
    if (!Array.isArray(value)) {
        return []
    }

    return value
        .map((item) => normalizeCandidate(item))
        .filter((candidate): candidate is SpeakerIdentityCandidate =>
            Boolean(candidate),
        )
}

function buildContextText(context: SpeakerContextInput): string {
    const mentionedProfiles = context.mentionedProfiles
        ?.map((profile) => {
            const name = trimText(profile.name)
            const handle = trimText(profile.handle)
            if (!name && !handle) {
                return null
            }

            return [
                `- ${name || 'Unknown profile'}`,
                handle ? `Handle: ${handle}` : null,
            ]
                .filter((part): part is string => Boolean(part))
                .join(' | ')
        })
        .filter((profile): profile is string => Boolean(profile))
        .join('\n')

    return [
        context.title ? `Title: ${context.title}` : null,
        context.description ? `Description: ${context.description}` : null,
        context.text ? `Post text: ${context.text}` : null,
        context.authorName ? `Author name: ${context.authorName}` : null,
        context.authorHandle ? `Author handle: ${context.authorHandle}` : null,
        mentionedProfiles
            ? `Mentioned Twitter profiles:\n${mentionedProfiles}`
            : null,
    ]
        .filter((part): part is string => Boolean(part?.trim()))
        .join('\n\n')
        .slice(0, MAX_CONTEXT_CHARS)
}

async function callSpeakerJson(params: {
    deps: SpeakerIdentificationDeps
    stage: string
    systemPrompt: string
    userPrompt: string
}): Promise<Record<string, unknown> | null> {
    if (!params.deps.userId) {
        logSpeakerIdentificationTiming(
            params.deps.services.logger,
            params.deps.contentEnrichmentTiming.speakerIdentification,
            'skipping AI provider call',
            {
                stage: params.stage,
                reason: 'missing-user',
            },
        )
        return null
    }

    let lastResponseContent = ''
    let lastParseError: string | undefined
    let hadJsonParseFailure = false

    for (let attempt = 1; attempt <= SPEAKER_JSON_MAX_ATTEMPTS; attempt += 1) {
        const userPrompt =
            attempt === 1
                ? params.userPrompt
                : buildJsonRetryMessage({
                      stage: params.stage,
                      responseContent: lastResponseContent,
                      parseError: lastParseError,
                  })
        const startedAt = Date.now()
        logSpeakerIdentificationTiming(
            params.deps.services.logger,
            params.deps.contentEnrichmentTiming.speakerIdentification,
            'starting AI provider call',
            {
                stage: params.stage,
                attempt,
                promptCharacters:
                    params.systemPrompt.length + userPrompt.length,
            },
        )

        try {
            const response =
                await params.deps.aiRuntimeWorkflow.executeProviderRuntimeTask({
                    userId: params.deps.userId,
                    taskKind: 'chat',
                    input: userPrompt,
                    instructionProfile: {
                        id: `speaker_identification_${params.stage}`,
                        version: '1',
                        instructions: params.systemPrompt,
                    },
                    resultContract: {
                        type: 'json',
                        schemaName: `speaker_identification_${params.stage}`,
                        schema: { type: 'object' },
                    },
                    metadata: { source: 'speaker_identification' },
                })
            const responseContent = JSON.stringify(response.structuredResult)
            const parsed = parseJsonObject(responseContent)
            lastResponseContent = responseContent
            lastParseError = parsed
                ? undefined
                : getJsonParseError(responseContent)
            hadJsonParseFailure = !parsed
            logSpeakerIdentificationTiming(
                params.deps.services.logger,
                params.deps.contentEnrichmentTiming.speakerIdentification,
                'completed AI provider call',
                {
                    stage: params.stage,
                    attempt,
                    elapsedMs: Date.now() - startedAt,
                    responseCharacters: responseContent.length,
                    parsed: Boolean(parsed),
                    parseError: lastParseError,
                },
            )
            if (parsed) {
                return parsed
            }
        } catch (error) {
            logSpeakerIdentificationTiming(
                params.deps.services.logger,
                params.deps.contentEnrichmentTiming.speakerIdentification,
                'failed AI provider call',
                {
                    stage: params.stage,
                    attempt,
                    elapsedMs: Date.now() - startedAt,
                    error:
                        error instanceof Error ? error.message : String(error),
                },
            )
            params.deps.services.backendSentry.captureException(error, {
                context: 'speaker-identification-provider-runtime',
                extras: {},
            })
            if (attempt === SPEAKER_JSON_MAX_ATTEMPTS) {
                return null
            }
        }
    }

    if (hadJsonParseFailure) {
        const error = new SpeakerIdentificationJsonParseError({
            stage: params.stage,
            attempts: SPEAKER_JSON_MAX_ATTEMPTS,
            parseError: lastParseError,
            responseContent: lastResponseContent,
        })
        params.deps.services.backendSentry.captureException(error, {
            context: 'speaker-identification-json-parse',
            extras: {
                stage: params.stage,
                attempts: SPEAKER_JSON_MAX_ATTEMPTS,
                parseError: lastParseError,
                responsePreview: lastResponseContent.slice(0, 2000),
            },
        })
        throw error
    }

    return null
}

export async function extractSpeakerCandidatesFromContext(params: {
    deps: SpeakerIdentificationDeps
    context: SpeakerContextInput
}): Promise<SpeakerIdentityCandidate[]> {
    const contextText = buildContextText(params.context)
    if (!contextText) {
        return []
    }

    const parsed = await callSpeakerJson({
        deps: params.deps,
        stage: 'extract-candidates',
        systemPrompt: `Extract likely conversation participants from social/video context.

Return ONLY one valid JSON object. Do not include markdown, code fences, commentary, analysis, corrections, or text outside the JSON object.

JSON shape:
{"participants":[{"name":"...","social_handles":[{"platform":"x","handle":"@...","url":"..."}],"organization":"...","background":"...","confidence":"high|medium|low","evidence":"short quote or clue","rationale":"short reason"}]}

Rules:
- Include people who likely speak in the video or conversation, not every named entity.
- Use title plus post text for Twitter, Reddit, and Facebook.
- Use title plus description for YouTube.
- Treat provided mentioned Twitter profiles as strong candidate inputs when deciding who may appear in a tweet video.
- Extract social handles only when they belong to that person.
- Leave uncertain fields out rather than inventing them.`,
        userPrompt: `Content type: ${params.context.contentType}

Context:
${contextText}`,
    })

    return parseCandidates(parsed?.participants)
}

function collectSpeakerExcerpts(
    transcript: VideoTranscriptMap | Record<string, TranscriptSegment[]>,
): Record<string, string> {
    const localized = normalizeLocalizedTranscriptMap(transcript)
    const preferredKey =
        selectPreferredLanguageKey(localized, 'en') ??
        getLocalizedTranscriptLanguageKeys(localized)[0]
    const segments = preferredKey ? localized[preferredKey] : null
    if (!Array.isArray(segments)) {
        return {}
    }

    const excerpts = new Map<string, { seconds: number; parts: string[] }>()
    for (const segment of segments) {
        const speakerId = segment.speakerId?.trim()
        const text = segment.text.trim()
        if (!speakerId || !text) {
            continue
        }
        const entry = excerpts.get(speakerId) ?? { seconds: 0, parts: [] }
        if (entry.seconds >= 60) {
            continue
        }
        entry.seconds += Math.max(0, Number(segment.duration) || 0)
        entry.parts.push(text)
        excerpts.set(speakerId, entry)
    }

    return Object.fromEntries(
        [...excerpts.entries()].map(([speakerId, entry]) => [
            speakerId,
            entry.parts.join(' ').slice(0, MAX_EXCERPT_CHARS),
        ]),
    )
}

function parseSpeakerMapping(
    parsed: Record<string, unknown> | null,
): SpeakerIdsMap {
    const speakers =
        parsed?.speakers && typeof parsed.speakers === 'object'
            ? (parsed.speakers as Record<string, unknown>)
            : {}
    const out: SpeakerIdsMap = {}

    for (const [speakerId, value] of Object.entries(speakers)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            continue
        }
        const candidates = parseCandidates(
            (value as Record<string, unknown>).candidates,
        )
        if (candidates.length > 0) {
            out[speakerId] = { candidates }
        }
    }

    return out
}

export async function identifyTranscriptSpeakerIds(params: {
    deps: SpeakerIdentificationDeps
    context: SpeakerContextInput
    transcript: VideoTranscriptMap
}): Promise<SpeakerIdsMap | null> {
    const speakerExcerpts = collectSpeakerExcerpts(params.transcript)
    if (Object.keys(speakerExcerpts).length === 0) {
        return null
    }

    const startedAt = Date.now()
    logSpeakerIdentificationTiming(
        params.deps.services.logger,
        params.deps.contentEnrichmentTiming.speakerIdentification,
        'starting transcript speaker id mapping',
        {
            contentType: params.context.contentType,
            speakerCount: Object.keys(speakerExcerpts).length,
        },
    )
    const participantCandidates = await extractSpeakerCandidatesFromContext({
        deps: params.deps,
        context: params.context,
    })
    const parsed = await callSpeakerJson({
        deps: params.deps,
        stage: 'map-speakers',
        systemPrompt: `Map diarized transcript speakers to participant candidates.

Return ONLY one valid JSON object. Do not include markdown, code fences, commentary, analysis, corrections, or text outside the JSON object.

JSON shape:
{"speakers":{"1":{"candidates":[{"name":"...","social_handles":[{"platform":"x","handle":"@...","url":"..."}],"organization":"...","background":"...","confidence":"high|medium|low","evidence":"short quote or clue","rationale":"short reason"}]}}}

Rules:
- Preserve the speaker ids from the input exactly.
- Rank all plausible candidate options for each speaker by confidence.
- Look for self-identification such as "I am", "I'm", "my name is", and "this is".
- Also detect introductions of other people; if speaker 1 says "this is Alice", that can rule out speaker 1 being Alice.
- Use topical context, roles, companies, organizations, and social handles from the original candidates.
- Do not invent names or handles. If no candidate is plausible for a speaker, return an empty candidates array for that speaker.`,
        userPrompt: `Content type: ${params.context.contentType}

Context:
${buildContextText(params.context)}

Participant candidates:
${JSON.stringify(participantCandidates)}

First cumulative 60 seconds per speaker:
${JSON.stringify(speakerExcerpts)}`,
    })

    const mapped = parseSpeakerMapping(parsed)
    logSpeakerIdentificationTiming(
        params.deps.services.logger,
        params.deps.contentEnrichmentTiming.speakerIdentification,
        'completed transcript speaker id mapping',
        {
            elapsedMs: Date.now() - startedAt,
            participantCandidateCount: participantCandidates.length,
            mappedSpeakerCount: Object.keys(mapped).length,
        },
    )
    return Object.keys(mapped).length > 0 ? mapped : null
}
