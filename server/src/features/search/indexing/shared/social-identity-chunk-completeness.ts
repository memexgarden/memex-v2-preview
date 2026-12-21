import {
    extractSocialDisplayNameParts,
    normalizeSocialDisplayName,
    normalizeSocialHandle,
} from '../../extractors/shared/social-text-chunks'
import { applyChunkContext } from '../../extractors/shared/chunk-context'
import { buildProfileChunkContextLines } from './canonical-chunks'

import type { SocialIdentityContentType } from '../../types'

export type { SocialIdentityContentType } from '../../types'

export type RequiredSocialIdentitySearchChunk = {
    chunkType: string
    text: string
}

export type SocialIdentitySearchChunkRow = {
    chunk_type: string | null
    text: string | null
}

function toRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function getMetadataString(
    metadata: Record<string, unknown>,
    key: string,
): string {
    const value = metadata[key]
    return typeof value === 'string' ? value.trim() : ''
}

function addDisplayNameChunks(
    chunks: RequiredSocialIdentitySearchChunk[],
    displayName: string,
): void {
    if (!displayName) {
        return
    }

    chunks.push({
        chunkType: 'title',
        text: displayName,
    })

    const normalizedName = normalizeSocialDisplayName(displayName)
    if (!normalizedName) {
        return
    }

    chunks.push({
        chunkType: 'social_name_text',
        text: normalizedName,
    })
    chunks.push(
        ...extractSocialDisplayNameParts(normalizedName).map((part) => ({
            chunkType: 'social_name_part',
            text: part,
        })),
    )
}

function addHandleChunks(
    chunks: RequiredSocialIdentitySearchChunk[],
    handle: string,
): void {
    const normalizedHandle = normalizeSocialHandle(handle)
    if (!normalizedHandle) {
        return
    }

    chunks.push(
        {
            chunkType: 'social_handle',
            text: normalizedHandle,
        },
        {
            chunkType: 'social_handle_text',
            text: normalizedHandle,
        },
    )
}

export function buildRequiredSocialIdentitySearchChunks(params: {
    contentType: SocialIdentityContentType
    metadata: unknown
}): RequiredSocialIdentitySearchChunk[] {
    const metadata = toRecord(params.metadata)
    const chunks: RequiredSocialIdentitySearchChunk[] = []

    if (
        params.contentType === 'twitterProfile' ||
        params.contentType === 'linkedinProfile'
    ) {
        addDisplayNameChunks(chunks, getMetadataString(metadata, 'author_name'))
        addHandleChunks(chunks, getMetadataString(metadata, 'author_handle'))
    } else {
        addDisplayNameChunks(chunks, getMetadataString(metadata, 'title'))
        addHandleChunks(chunks, getMetadataString(metadata, 'channel_handle'))
    }

    const description = getMetadataString(metadata, 'description')
    if (description) {
        chunks.push({
            chunkType: 'summary',
            text:
                params.contentType === 'linkedinProfile'
                    ? applyChunkContext({
                          contextLines: buildProfileChunkContextLines(metadata),
                          bodyText: description,
                      })
                    : description,
        })
    }

    return chunks
}

export function hasRequiredSocialIdentitySearchChunks(params: {
    rows: SocialIdentitySearchChunkRow[]
    requiredChunks: RequiredSocialIdentitySearchChunk[]
}): boolean {
    if (params.requiredChunks.length === 0) {
        return false
    }

    const availableTextsByChunkType = new Map<string, Set<string>>()
    for (const row of params.rows) {
        if (!row.chunk_type || typeof row.text !== 'string') {
            continue
        }

        const texts = availableTextsByChunkType.get(row.chunk_type) ?? new Set()
        texts.add(row.text.trim())
        availableTextsByChunkType.set(row.chunk_type, texts)
    }

    return params.requiredChunks.every((chunk) =>
        availableTextsByChunkType.get(chunk.chunkType)?.has(chunk.text),
    )
}
