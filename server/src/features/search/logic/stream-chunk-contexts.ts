import type {
    SearchChunkContextsByResultId,
    SearchChunkMatchContextsByResultId,
} from '@app/common/features/cloud-functions/services/types'
import { MAX_STREAM_RESULT_CHUNK_MATCHES } from '.'

export const compactStreamChunkMatchContextsByResultId = (
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId,
): SearchChunkMatchContextsByResultId => {
    const compacted: SearchChunkMatchContextsByResultId = {}
    for (const [resultId, matches] of Object.entries(
        chunkMatchContextsByResultId,
    )) {
        if (!Array.isArray(matches) || matches.length === 0) {
            continue
        }
        compacted[resultId] = matches.slice(0, MAX_STREAM_RESULT_CHUNK_MATCHES)
    }
    return compacted
}

export const filterDefinedChunkContextsByResultId = (
    chunkContextsByResultId: SearchChunkContextsByResultId,
): SearchChunkContextsByResultId => {
    const filtered: SearchChunkContextsByResultId = {}
    for (const [resultId, context] of Object.entries(chunkContextsByResultId)) {
        if (context) {
            filtered[resultId] = context
        }
    }
    return filtered
}
