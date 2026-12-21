#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'

import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const contentEntityId = requiredArgument('content-entity-id')
const artifactPath = requiredArgument('artifact')
const expectsImages = process.argv.includes('--media-expectation=image')

async function main(): Promise<void> {
    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    const timeoutMs = Number(
        process.env.UI_E2E_SOCIAL_ENRICHMENT_VERIFY_TIMEOUT_MS ?? 180_000,
    )
    const deadline = Date.now() + timeoutMs
    let requests: ContentProcessingRequest[] = []
    let imageReadiness: ImageReadiness | undefined
    let passed = false

    do {
        requests = await storage.readRows<ContentProcessingRequest>(
            'content_processing_requests',
            [
                'id',
                'user_id',
                'content_entity_id',
                'overall_status',
                'enrichment_status',
                'enrichment_finished_at',
                'last_error_stage',
            ],
            [
                { column: 'user_id', operator: 'eq', value: userId },
                {
                    column: 'content_entity_id',
                    operator: 'eq',
                    value: contentEntityId,
                },
            ],
        )
        if (expectsImages) {
            const rows = await storage.readRows<ImageReadiness>(
                'ui_e2e_image_enrichment_readiness',
                ['image_count', 'described_image_count'],
                [
                    { column: 'user_id', operator: 'eq', value: userId },
                    {
                        column: 'content_entity_id',
                        operator: 'eq',
                        value: contentEntityId,
                    },
                ],
            )
            imageReadiness = rows[0]
        }
        const imagesReady =
            !expectsImages ||
            (Number(imageReadiness?.image_count) > 0 &&
                Number(imageReadiness?.image_count) ===
                    Number(imageReadiness?.described_image_count))
        passed =
            imagesReady &&
            requests.some(
                (request) =>
                    isCompletedEnrichment(request) ||
                    (expectsImages &&
                        request.enrichment_status === 'skipped' &&
                        request.overall_status === 'completed' &&
                        request.last_error_stage == null),
            )
        if (passed) break
        await delay(500)
    } while (Date.now() < deadline)

    const report = {
        schemaVersion: 'ui-e2e.social-media-enrichment-verification/v1',
        passed,
        contentEntityId,
        userId,
        requests,
        imageReadiness,
    }
    fs.mkdirSync(path.dirname(artifactPath), {
        recursive: true,
    })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.passed) process.exitCode = 1
}

type ContentProcessingRequest = {
    id: string
    user_id: string
    content_entity_id: string | null
    overall_status: string
    enrichment_status: string | null
    enrichment_finished_at: string | null
    last_error_stage: string | null
}

type ImageReadiness = {
    image_count: number | string
    described_image_count: number | string
}

function isCompletedEnrichment(request: ContentProcessingRequest): boolean {
    return (
        request.enrichment_status === 'completed' &&
        request.enrichment_finished_at != null &&
        request.last_error_stage == null
    )
}

function requiredArgument(name: string): string {
    const prefix = `--${name}=`
    const value = process.argv.find((argument) => argument.startsWith(prefix))
    if (!value || value.slice(prefix.length).trim().length === 0) {
        throw new Error(`--${name} is required`)
    }
    return value.slice(prefix.length)
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

await main()
