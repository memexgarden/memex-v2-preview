import fs from 'node:fs'
import path from 'node:path'

import type { DiagnosticFilter } from '../src/production-diagnostics/contracts.js'
import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const sourceUrl = requiredArgument('source-url')
const artifactPath = requiredArgument('artifact')
const baselineArtifactPath = optionalArgument('baseline-artifact')
const captureBaseline = process.argv.includes('--capture-baseline')

async function main(): Promise<void> {
    let report: Record<string, unknown>
    try {
        report = captureBaseline
            ? await captureStorageBaseline()
            : await verifyScreenshotNote()
    } catch (error) {
        report = {
            schemaVersion: 'ui-e2e.youtube-screenshot-note-storage/v1',
            passed: false,
            sourceUrl,
            error: error instanceof Error ? error.message : String(error),
        }
    }

    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (report.passed !== true) process.exitCode = 1
}

async function captureStorageBaseline(): Promise<Record<string, unknown>> {
    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    const annotations = await readUserAnnotations(storage, userId)

    return {
        schemaVersion: 'ui-e2e.youtube-screenshot-note-storage-baseline/v1',
        passed: true,
        sourceUrl,
        userId,
        annotationIds: annotations.map(({ id }) => id).sort(),
        capturedAt: new Date().toISOString(),
    }
}

async function verifyScreenshotNote(): Promise<Record<string, unknown>> {
    if (!baselineArtifactPath) {
        throw new Error('--baseline-artifact is required for verification')
    }
    const baseline = JSON.parse(
        fs.readFileSync(baselineArtifactPath, 'utf8'),
    ) as {
        userId?: unknown
        annotationIds?: unknown
        sourceUrl?: unknown
    }
    if (
        typeof baseline.userId !== 'string' ||
        !Array.isArray(baseline.annotationIds) ||
        baseline.annotationIds.some((id) => typeof id !== 'string') ||
        baseline.sourceUrl !== sourceUrl
    ) {
        throw new Error('Screenshot note baseline does not match this source')
    }

    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    if (userId !== baseline.userId) {
        throw new Error('Authenticated E2E user changed after baseline capture')
    }

    const baselineAnnotationIds = new Set(baseline.annotationIds as string[])
    const annotations = await readUserAnnotations(storage, userId)
    const newAnnotations = annotations.filter(
        ({ id }) => !baselineAnnotationIds.has(id),
    )
    if (newAnnotations.length !== 1) {
        throw new Error(
            `Expected one newly saved screenshot note; found ${newAnnotations.length}`,
        )
    }
    const annotation = newAnnotations[0]
    const annotationId = annotation.id

    const annotationReferences = await storage.readRows<RelationshipRow>(
        'content_entities_relationships',
        ['source_id', 'target_id', 'relationship_type'],
        [
            { column: 'source_id', operator: 'eq', value: annotationId },
            { column: 'relationship_type', operator: 'eq', value: 'reference' },
        ],
    )
    const selectorIds = annotationReferences.map(({ target_id }) => target_id)
    if (selectorIds.length === 0) {
        throw new Error('The new note has no persisted reference selector')
    }

    const selectors = await storage.readRows<SelectorRow>(
        'content_entities',
        ['id', 'type', 'metadata'],
        [
            { column: 'id', operator: 'in', value: selectorIds },
            { column: 'type', operator: 'eq', value: 'selector' },
        ],
    )
    const screenshotSelectors = selectors.filter(
        (selector) => selectorMetadata(selector).selector_type === 'video_screenshot',
    )
    if (screenshotSelectors.length !== 1) {
        throw new Error(
            `Expected one screenshot selector linked from the note; found ${screenshotSelectors.length}`,
        )
    }

    const screenshotSelector = screenshotSelectors[0]
    if (!containsScreenshotReference(annotation.metadata, screenshotSelector.id)) {
        throw new Error(
            'The new note body does not contain its screenshot reference',
        )
    }
    const imageId = selectorMetadata(screenshotSelector).image_id
    if (typeof imageId !== 'string' || imageId.trim().length === 0) {
        throw new Error('The persisted screenshot selector has no image ID')
    }

    const expectedVideoExternalId = getYoutubeVideoId(sourceUrl)
    const selectorRelationships = await storage.readRows<RelationshipRow>(
        'content_entities_relationships',
        ['source_id', 'target_id', 'relationship_type'],
        [
            { column: 'source_id', operator: 'eq', value: screenshotSelector.id },
            { column: 'relationship_type', operator: 'eq', value: 'selector' },
        ],
    )
    const videoTargetIds = selectorRelationships.map(({ target_id }) => target_id)
    const videoTargets = videoTargetIds.length
        ? await storage.readRows<VideoRow>(
              'content_entities',
              ['id', 'type', 'external_id'],
              [
                  { column: 'id', operator: 'in', value: videoTargetIds },
                  { column: 'type', operator: 'eq', value: 'youtube' },
                  {
                      column: 'external_id',
                      operator: 'eq',
                      value: expectedVideoExternalId,
                  },
              ],
          )
        : []
    if (videoTargets.length !== 1) {
        throw new Error(
            `The screenshot selector is not linked to the tested YouTube video ${expectedVideoExternalId}`,
        )
    }

    const imageStoragePath = `images/${userId}/${imageId}`
    const imageBytes = await readImageObject(storage, imageStoragePath)
    if (imageBytes.byteLength === 0) {
        throw new Error('The persisted screenshot image object is empty')
    }

    return {
        schemaVersion: 'ui-e2e.youtube-screenshot-note-storage/v1',
        passed: true,
        sourceUrl,
        userId,
        newAnnotationIds: [annotationId],
        screenshotSelectorId: screenshotSelector.id,
        imageId,
        imageStoragePath,
        imageByteLength: imageBytes.byteLength,
        videoContentEntityId: videoTargets[0].id,
        videoExternalId: expectedVideoExternalId,
        verifiedAt: new Date().toISOString(),
    }
}

async function readUserAnnotations(
    storage: PersistenceVerificationStorage,
    userId: string,
): Promise<AnnotationRow[]> {
    return storage.readRows('content_entities', ['id', 'metadata'], [
        { column: 'user_id', operator: 'eq', value: userId },
        { column: 'type', operator: 'eq', value: 'annotation' },
    ])
}

async function readImageObject(
    storage: PersistenceVerificationStorage,
    storagePath: string,
): Promise<Uint8Array> {
    let lastError: unknown
    for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
            return await storage.readStorageObject('images', storagePath)
        } catch (error) {
            lastError = error
            await new Promise((resolve) => setTimeout(resolve, 500))
        }
    }
    throw new Error(
        `Screenshot object was not available after 10 seconds: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    )
}

function containsScreenshotReference(value: unknown, selectorId: string): boolean {
    if (Array.isArray(value)) {
        return value.some((entry) =>
            containsScreenshotReference(entry, selectorId),
        )
    }
    if (value == null || typeof value !== 'object') return false

    const object = value as Record<string, unknown>
    const attrs =
        object.attrs != null && typeof object.attrs === 'object'
            ? (object.attrs as Record<string, unknown>)
            : undefined
    if (
        object.type === 'memex-reference' &&
        attrs?.contentId === selectorId
    ) {
        return true
    }
    return Object.values(object).some((entry) =>
        containsScreenshotReference(entry, selectorId),
    )
}

function selectorMetadata(selector: SelectorRow): Record<string, unknown> {
    if (
        selector.metadata == null ||
        typeof selector.metadata !== 'object' ||
        Array.isArray(selector.metadata)
    ) {
        return {}
    }
    return selector.metadata as Record<string, unknown>
}

function getYoutubeVideoId(url: string): string {
    const videoId = new URL(url).searchParams.get('v')
    if (!videoId) throw new Error('The source URL has no YouTube video ID')
    return videoId
}

function requiredArgument(name: string): string {
    const value = optionalArgument(name)
    if (!value) throw new Error(`Missing --${name}`)
    return value
}

function optionalArgument(name: string): string | undefined {
    const prefix = `--${name}=`
    return process.argv.find((argument) => argument.startsWith(prefix))?.slice(
        prefix.length,
    )
}

interface RelationshipRow {
    source_id: string
    target_id: string
    relationship_type: string
}

interface AnnotationRow {
    id: string
    metadata: unknown
}

interface SelectorRow {
    id: string
    type: string
    metadata: unknown
}

interface VideoRow {
    id: string
    type: string
    external_id: string | null
}

void main()
