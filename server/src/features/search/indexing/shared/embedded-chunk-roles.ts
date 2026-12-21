import type { PendingEmbedding } from './types'

type ChunkRole = PendingEmbedding['type']

/** Exact-match identity terms: indexing never embeds them. */
export const UNEMBEDDED_CHUNK_ROLES: readonly string[] = [
    'social_handle',
    'social_handle_text',
    'social_name_text',
    'social_name_part',
]

/** The content types that embed only some of their chunks, with those roles. */
export const EMBEDDED_CHUNK_ROLES_BY_TYPE = {
    twitterProfile: ['summary', 'description', 'imageDescription'],
    linkedinProfile: ['summary', 'description', 'imageDescription'],
    instagramProfile: ['summary', 'description', 'imageDescription'],
    linkedinCompany: ['title', 'summary', 'metadata'],
} satisfies Record<string, ChunkRole[]>

export function keepEmbeddedChunkRoles(
    type: keyof typeof EMBEDDED_CHUNK_ROLES_BY_TYPE,
    embeddings: PendingEmbedding[],
): PendingEmbedding[] {
    const roles: ChunkRole[] = EMBEDDED_CHUNK_ROLES_BY_TYPE[type]
    return embeddings.filter((embedding) => roles.includes(embedding.type))
}
