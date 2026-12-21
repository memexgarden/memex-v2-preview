#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import {
    getMemexSourcePacketMetadata,
    type AiRuntimeSourcePacket,
} from '@app/common/features/ai-runtime'

import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const contentEntityId = requiredArgument('content-entity-id')
const artifactPath = requiredArgument('artifact')
const mediaExpectation = optionalArgument('media-expectation')
const notBefore = optionalArgument('not-before')
const minimumExecutions = Number(optionalArgument('min-executions') ?? 2)
if (!Number.isInteger(minimumExecutions) || minimumExecutions < 1) {
    throw new Error('--min-executions must be a positive integer')
}

async function main(): Promise<void> {
    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    const deadline =
        Date.now() +
        Number(
            process.env.UI_E2E_AGENT_CHAT_WORKFLOW_VERIFY_TIMEOUT_MS ?? 180_000,
        )
    let evidence: WorkflowEvidence | undefined

    do {
        evidence = await readWorkflowEvidence(storage)
        if (evidence.passed) break
        await delay(500)
    } while (Date.now() < deadline)

    const report = {
        schemaVersion: 'ui-e2e.extension-agent-chat-workflow-verification/v1',
        contentEntityId,
        userId,
        notBefore: notBefore ?? null,
        mediaExpectation: mediaExpectation ?? null,
        minimumExecutions,
        ...evidence,
        passed: evidence?.passed === true,
    }
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.passed) process.exitCode = 1
}

async function readWorkflowEvidence(
    storage: PersistenceVerificationStorage,
): Promise<WorkflowEvidence> {
    const entities = await storage.readRows<ContentEntityRow>(
        'content_entities',
        process.env.UI_E2E_DEPLOYED_ENVIRONMENT === 'true'
            ? ['id']
            : ['id', 'metadata'],
        [{ column: 'id', operator: 'eq', value: contentEntityId }],
    )
    const executions = readExecutionPayloads().filter(
        (execution) =>
            (!notBefore || execution.capturedAt >= notBefore) &&
            execution.sourcePackets?.some(
                (packet) =>
                    getMemexSourcePacketMetadata(packet).rootContentEntityId ===
                    contentEntityId,
            ),
    )
    const executionIds = unique(
        executions.map((execution) => execution.executionId),
    )
    const threadIds = unique(executions.map((execution) => execution.threadId))
    const media =
        process.env.UI_E2E_DEPLOYED_ENVIRONMENT === 'true' &&
        mediaExpectation === 'image'
            ? await readDeployedImageEvidence(storage)
            : await readMediaEvidence(storage, entities[0]?.metadata)
    const sourceTexts = executions.map((execution) =>
        execution.sourcePackets
            .filter(
                (packet) =>
                    getMemexSourcePacketMetadata(packet).rootContentEntityId ===
                    contentEntityId,
            )
            .flatMap((packet) => packet.segments.map((segment) => segment.text))
            .join('\n'),
    )
    const mediaIncludedInChat = media.markers
        ? executions.length >= minimumExecutions &&
          sourceTexts.every((text) =>
              media.markers!.every((marker) =>
                  containsNormalized(text, marker),
              ),
          )
        : media.marker == null ||
          (executions.length >= minimumExecutions &&
              (sourceTexts.every((text) =>
                  containsNormalized(text, media.marker!),
              ) ||
                  (mediaExpectation === 'image' &&
                      sourceTexts.some((text) =>
                          containsNormalized(text, media.marker!),
                      ) &&
                      sourceTexts.every(containsImageDescription))))

    return {
        passed:
            entities.length === 1 &&
            executionIds.length >= minimumExecutions &&
            media.available &&
            mediaIncludedInChat,
        providerThreadIds: threadIds,
        executionIds,
        media: {
            available: media.available,
            expectation: mediaExpectation ?? null,
            includedInChat: mediaIncludedInChat,
            markerLength: media.marker?.length ?? 0,
        },
        error: buildError({
            entityCount: entities.length,
            executionCount: executionIds.length,
            mediaAvailable: media.available,
            mediaIncludedInChat,
        }),
    }
}

async function readDeployedImageEvidence(
    storage: PersistenceVerificationStorage,
): Promise<MediaEvidence> {
    const readiness = await storage.readRows<{
        image_count: number
        described_image_count: number
    }>(
        'ui_e2e_image_enrichment_readiness',
        [
            'user_id',
            'content_entity_id',
            'image_count',
            'described_image_count',
        ],
        [
            {
                column: 'content_entity_id',
                operator: 'eq',
                value: contentEntityId,
            },
        ],
    )
    const artifactRoot = process.env.UI_E2E_RUN_ARTIFACT_ROOT
    if (!artifactRoot) throw new Error('UI_E2E_RUN_ARTIFACT_ROOT is required')
    const capturedPath = path.join(
        artifactRoot,
        'provider-persisted-image-descriptions.jsonl',
    )
    const captured = fs.existsSync(capturedPath)
        ? fs
              .readFileSync(capturedPath, 'utf8')
              .split('\n')
              .filter(Boolean)
              .map(
                  (line) =>
                      JSON.parse(line) as {
                          capturedAt: string
                          contentEntityId: string
                          descriptions: string[]
                      },
              )
        : []
    const descriptions =
        captured.find(
            (entry) =>
                entry.contentEntityId === contentEntityId &&
                (!notBefore || entry.capturedAt >= notBefore),
        )?.descriptions ?? []
    const stored = readiness[0]
    return stored &&
        stored.image_count > 0 &&
        stored.described_image_count === stored.image_count &&
        descriptions.length >= stored.image_count
        ? {
              available: true,
              marker: normalizedMarker(descriptions[0]),
              markers: descriptions.map(normalizedMarker),
          }
        : { available: false }
}

function readExecutionPayloads(): ExecutionPayload[] {
    const artifactRoot = process.env.UI_E2E_RUN_ARTIFACT_ROOT
    if (!artifactRoot) throw new Error('UI_E2E_RUN_ARTIFACT_ROOT is required')
    const payloadPath = path.join(
        artifactRoot,
        'provider-execution-payloads.jsonl',
    )
    if (!fs.existsSync(payloadPath)) return []
    return fs
        .readFileSync(payloadPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ExecutionPayload)
}

async function readMediaEvidence(
    storage: PersistenceVerificationStorage,
    metadata: unknown,
): Promise<MediaEvidence> {
    if (!mediaExpectation) return { available: true }
    if (mediaExpectation === 'image') {
        const description = collectImageDescriptions(metadata)[0]
        return description
            ? { available: true, marker: normalizedMarker(description) }
            : { available: false }
    }
    if (mediaExpectation === 'video') {
        const embeddedTranscript = collectVideoTranscriptText(metadata)
        if (embeddedTranscript) {
            return {
                available: true,
                marker: normalizedMarker(embeddedTranscript),
            }
        }
        const sourceValues = new Set(collectStrings(metadata))
        const transcriptions = await storage.readRows<MediaTranscriptionRow>(
            'media_transcriptions',
            ['data', 'identifiers'],
            [],
        )
        const transcription = transcriptions.find(({ identifiers }) =>
            identifiers.some((identifier) => sourceValues.has(identifier)),
        )
        const text = transcription
            ? transcriptionText(transcription.data)
            : undefined
        return text
            ? { available: true, marker: normalizedMarker(text) }
            : { available: false }
    }
    throw new Error(`Unsupported media expectation: ${mediaExpectation}`)
}

function collectImageDescriptions(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(collectImageDescriptions)
    if (!isRecord(value)) return []
    const directDescription =
        value.type === 'image' && typeof value.description === 'string'
            ? [value.description]
            : []
    const imageAnalysis = value.image_analysis
    const descriptions = isRecord(imageAnalysis)
        ? Object.values(imageAnalysis)
              .flatMap((entry) =>
                  isRecord(entry) && typeof entry.description === 'string'
                      ? [entry.description]
                      : [],
              )
              .filter((description) => description.trim().length > 0)
        : []
    return [
        ...directDescription,
        ...descriptions,
        ...Object.values(value).flatMap((entry) =>
            collectImageDescriptions(entry),
        ),
    ]
}

function collectVideoTranscriptText(value: unknown): string {
    if (Array.isArray(value))
        return value.map(collectVideoTranscriptText).filter(Boolean).join(' ')
    if (!isRecord(value)) return ''
    if (value.type === 'video' && value.transcript != null) {
        return collectTranscriptSegments(value.transcript).join(' ')
    }
    return Object.values(value)
        .map(collectVideoTranscriptText)
        .filter(Boolean)
        .join(' ')
}

function collectTranscriptSegments(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(collectTranscriptSegments)
    if (!isRecord(value)) return []
    if (typeof value.text === 'string' && value.text.trim()) {
        return [value.text.trim()]
    }
    return Object.values(value).flatMap(collectTranscriptSegments)
}

function collectStrings(value: unknown): string[] {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.flatMap(collectStrings)
    if (!isRecord(value)) return []
    return Object.values(value).flatMap(collectStrings)
}

function transcriptionText(value: unknown): string | undefined {
    if (!isRecord(value)) return undefined
    if (
        typeof value.transcript_text === 'string' &&
        value.transcript_text.trim()
    ) {
        return value.transcript_text
    }
    if (!Array.isArray(value.transcript)) return undefined
    const text = value.transcript
        .flatMap((segment) =>
            isRecord(segment) && typeof segment.text === 'string'
                ? [segment.text]
                : [],
        )
        .join(' ')
        .trim()
    return text || undefined
}

function containsNormalized(haystack: string, marker: string): boolean {
    return normalize(haystack).includes(normalize(marker))
}

function containsImageDescription(sourceText: string): boolean {
    return /(?:^|\n)Description:\s*[^\n]{20,}/i.test(sourceText)
}

function normalizedMarker(value: string): string {
    return value.trim().slice(0, 120)
}

function normalize(value: string): string {
    return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

function buildError(input: {
    entityCount: number
    executionCount: number
    mediaAvailable: boolean
    mediaIncludedInChat: boolean
}): string | undefined {
    if (input.entityCount !== 1)
        return `Expected one current content entity, found ${input.entityCount}`
    if (input.executionCount < minimumExecutions)
        return `Expected ${minimumExecutions} Ask AI execution(s) with this content in the provider request, found ${input.executionCount}`
    if (!input.mediaAvailable)
        return `The expected ${mediaExpectation} metadata was not imported`
    if (!input.mediaIncludedInChat)
        return `The imported ${mediaExpectation} metadata was not present in the Ask AI provider request payloads`
    return undefined
}

type ContentEntityRow = { id: string; metadata: unknown }
type MediaEvidence = { available: boolean; marker?: string; markers?: string[] }
type ExecutionPayload = {
    capturedAt: string
    executionId: string
    threadId: string
    sourcePackets: AiRuntimeSourcePacket[]
}
type MediaTranscriptionRow = { data: unknown; identifiers: string[] }
type WorkflowEvidence = {
    passed: boolean
    providerThreadIds: string[]
    executionIds: string[]
    media: {
        available: boolean
        expectation: string | null
        includedInChat: boolean
        markerLength: number
    }
    error?: string
}

function unique(values: string[]): string[] {
    return [...new Set(values)].sort()
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function optionalArgument(name: string): string | undefined {
    const prefix = `--${name}=`
    const value = process.argv.find((argument) => argument.startsWith(prefix))
    return value?.slice(prefix.length).trim() || undefined
}

function requiredArgument(name: string): string {
    const value = optionalArgument(name)
    if (!value) throw new Error(`--${name} is required`)
    return value
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

await main()
