import type { MediaTranscription } from '../types'
import type { CommonStorageModuleDeps } from '../../../storage/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import { getNowIso } from '@app/common/storage/database-helpers'

const toCommonJson = (value: unknown): CommonJson => value as CommonJson
const asMediaTranscription = (value: CommonJson): MediaTranscription => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid media transcription payload')
    }
    const maybeTranscription = value as Record<string, unknown>
    return {
        id: String(maybeTranscription.id ?? ''),
        created_at: Number(maybeTranscription.created_at ?? 0),
        updated_at: Number(maybeTranscription.updated_at ?? 0),
        transcript: Array.isArray(maybeTranscription.transcript)
            ? (maybeTranscription.transcript as MediaTranscription['transcript'])
            : [],
        transcript_text:
            typeof maybeTranscription.transcript_text === 'string'
                ? maybeTranscription.transcript_text
                : undefined,
        metadata:
            (maybeTranscription.metadata as MediaTranscription['metadata']) ??
            ({} as MediaTranscription['metadata']),
        identifiers: Array.isArray(maybeTranscription.identifiers)
            ? (maybeTranscription.identifiers as MediaTranscription['identifiers'])
            : [],
    }
}

export class MediaTranscriptionStorage {
    constructor(private readonly deps: CommonStorageModuleDeps) {}

    async saveTranscription(transcription: MediaTranscription): Promise<void> {
        const now = getNowIso()
        const { error } = await this.deps.storage
            .from('media_transcriptions')
            .upsert({
                id: transcription.id,
                identifiers: transcription.identifiers,
                data: toCommonJson(transcription),
                created_at: now,
                updated_at: now,
            })
        if (error) {
            throw error
        }
    }

    async getTranscription(id: string): Promise<MediaTranscription | null> {
        const { data, error } = await this.deps.storage
            .from('media_transcriptions')
            .select('data')
            .eq('id', id)
            .maybeSingle()
        if (error) {
            throw error
        }
        if (!data) {
            return null
        }
        return asMediaTranscription(data.data)
    }

    async findTranscriptionByIdentifiers(
        identifiers: string[],
        requestOptions?: { signal?: AbortSignal },
    ): Promise<MediaTranscription[]> {
        const signal = requestOptions?.signal
        signal?.throwIfAborted()
        const query = this.deps.storage
            .from('media_transcriptions')
            .select('data')
            .overlaps('identifiers', identifiers)
        const { data, error } = await (signal
            ? query.abortSignal(signal)
            : query)
        signal?.throwIfAborted()
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => asMediaTranscription(row.data))
    }
}
