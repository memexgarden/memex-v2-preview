import type { ContentEnrichmentTiming } from '~/features/content-enrichment/types'

export function readContentEnrichmentTiming(): ContentEnrichmentTiming {
    const runtime = globalThis as typeof globalThis & {
        process?: { env?: Record<string, string | undefined> }
        Deno?: { env?: { get(name: string): string | undefined } }
    }

    return {
        speakerIdentification:
            runtime.process?.env?.E2E_TIMING_LOGS === 'true' ||
            runtime.process?.env?.SPEAKER_ID_TIMING_LOGS === 'true' ||
            runtime.Deno?.env?.get('E2E_TIMING_LOGS') === 'true' ||
            runtime.Deno?.env?.get('SPEAKER_ID_TIMING_LOGS') === 'true',
        transcription:
            runtime.process?.env?.TRANSCRIPTION_TIMING_LOGS === 'true' ||
            runtime.process?.env?.E2E_TIMING_LOGS === 'true' ||
            runtime.Deno?.env?.get('TRANSCRIPTION_TIMING_LOGS') === 'true' ||
            runtime.Deno?.env?.get('E2E_TIMING_LOGS') === 'true',
    }
}
