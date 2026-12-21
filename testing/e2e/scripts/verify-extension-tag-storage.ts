#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'

import { getContentIdForUrl } from '../../../common/src/features/page-interactions/utils.ts'
import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const tagName = requiredArgument('tag-name')
const sourceUrls = requiredArguments('source-url')
const artifactPath = optionalArgument('artifact')

async function main(): Promise<void> {
    if (sourceUrls.length < 2) {
        throw new Error('Expected at least two --source-url arguments')
    }
    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    const expectedExternalIds = sourceUrls.map(getContentIdForUrl)
    const deadline =
        Date.now() +
        Number(process.env.UI_E2E_EXTENSION_TAG_VERIFY_TIMEOUT_MS ?? 60_000)

    let tags: TagRow[] = []
    let contentEntities: ContentEntityRow[] = []
    let libraryEntries: UserContentEntityRow[] = []
    let tagAssignments: TagAssignmentRow[] = []
    do {
        tags = await storage.readRows<TagRow>(
            'user_tags',
            ['id', 'user_id', 'name'],
            [
                { column: 'user_id', operator: 'eq', value: userId },
                { column: 'name', operator: 'eq', value: tagName },
            ],
        )
        contentEntities = await storage.readUserContentRoots<ContentEntityRow>(
            userId,
            ['id', 'type', 'external_id'],
            [
                { column: 'type', operator: 'eq', value: 'web' },
                {
                    column: 'external_id',
                    operator: 'in',
                    value: expectedExternalIds,
                },
            ],
        )

        const contentIds = contentEntities.map((entry) => entry.id)
        if (contentIds.length > 0) {
            libraryEntries = await storage.readRows<UserContentEntityRow>(
                'user_content_entities',
                ['id', 'user_id', 'content_id'],
                [
                    { column: 'user_id', operator: 'eq', value: userId },
                    { column: 'content_id', operator: 'in', value: contentIds },
                ],
            )
        }

        if (tags.length === 1 && contentIds.length > 0) {
            tagAssignments = await storage.readRows<TagAssignmentRow>(
                'user_content_entity_tags',
                ['id', 'user_id', 'content_entity_id', 'tag_id'],
                [
                    { column: 'user_id', operator: 'eq', value: userId },
                    { column: 'tag_id', operator: 'eq', value: tags[0].id },
                    {
                        column: 'content_entity_id',
                        operator: 'in',
                        value: contentIds,
                    },
                ],
            )
        }

        if (
            tags.length === 1 &&
            hasEveryExternalId(contentEntities, expectedExternalIds) &&
            hasEveryContentId(libraryEntries, contentEntities) &&
            hasEveryContentId(tagAssignments, contentEntities)
        ) {
            break
        }
        await delay(500)
    } while (Date.now() < deadline)

    const report = {
        schemaVersion: 'ui-e2e.extension-tag-storage-verification/v1',
        passed:
            tags.length === 1 &&
            hasEveryExternalId(contentEntities, expectedExternalIds) &&
            hasEveryContentId(libraryEntries, contentEntities) &&
            hasEveryContentId(tagAssignments, contentEntities),
        userId,
        tagName,
        sourceUrls,
        expectedExternalIds,
        tags,
        contentEntities,
        libraryEntries,
        tagAssignments,
    }
    writeReport(report)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.passed) process.exitCode = 1
}

type TagRow = { id: string; user_id: string; name: string }
type ContentEntityRow = { id: string; type: string; external_id: string | null }
type UserContentEntityRow = { id: string; user_id: string; content_id: string }
type TagAssignmentRow = {
    id: string
    user_id: string
    content_entity_id: string
    tag_id: string
}

function hasEveryExternalId(
    contentEntities: ContentEntityRow[],
    expectedExternalIds: string[],
): boolean {
    const found = new Set(contentEntities.map((entry) => entry.external_id))
    return expectedExternalIds.every((externalId) => found.has(externalId))
}

function hasEveryContentId(
    rows: Array<{ content_id?: string; content_entity_id?: string }>,
    contentEntities: ContentEntityRow[],
): boolean {
    const expectedContentIds = new Set(contentEntities.map((entry) => entry.id))
    const found = new Set(
        rows
            .map((row) => row.content_id ?? row.content_entity_id)
            .filter(Boolean),
    )
    return (
        expectedContentIds.size === sourceUrls.length &&
        [...expectedContentIds].every((contentId) => found.has(contentId))
    )
}

function optionalArgument(name: string): string | undefined {
    return process.argv
        .find((argument) => argument.startsWith(`--${name}=`))
        ?.slice(name.length + 3)
}

function requiredArgument(name: string): string {
    const value = optionalArgument(name)
    if (!value) throw new Error(`Missing --${name}=...`)
    return value
}

function requiredArguments(name: string): string[] {
    const values = process.argv
        .filter((argument) => argument.startsWith(`--${name}=`))
        .map((argument) => argument.slice(name.length + 3))
    if (values.length === 0) throw new Error(`Missing --${name}=...`)
    return values
}

function writeReport(report: unknown): void {
    if (!artifactPath) return
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

try {
    await main()
} catch (error) {
    const report = {
        schemaVersion: 'ui-e2e.extension-tag-storage-verification/v1',
        passed: false,
        tagName,
        error: error instanceof Error ? error.message : String(error),
    }
    writeReport(report)
    process.stderr.write(`${JSON.stringify(report, null, 2)}\n`)
    process.exitCode = 1
}
