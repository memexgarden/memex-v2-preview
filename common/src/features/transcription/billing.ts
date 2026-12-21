import {
    TRANSCRIPTION_BILLING_INTERVAL_SECONDS,
    USAGE_LIST_PRICE_MICROS,
} from '@app/common/features/usage-pricing/types'
import type { TranscriptionProvider, TranscriptionQuality } from './types'

export type TranscriptionBillingOptions = {
    speakerId?: boolean
    transcriptionQuality?: TranscriptionQuality
}

export function getTranscriptionQuality(
    options?: TranscriptionBillingOptions | null,
): TranscriptionQuality {
    if (
        options?.transcriptionQuality === 'cheap' ||
        options?.transcriptionQuality === 'standard' ||
        options?.transcriptionQuality === 'premium'
    ) {
        return options.transcriptionQuality
    }

    return options?.speakerId === true ? 'standard' : 'cheap'
}

export function getTranscriptionProviderForQuality(
    quality: TranscriptionQuality,
    options?: { speakerId?: boolean } | null,
): TranscriptionProvider {
    if (quality === 'premium') {
        return 'elevenlabs'
    }

    if (quality === 'standard' || options?.speakerId === true) {
        return 'xai'
    }

    return 'groq'
}

export function getTranscriptionUsageMicrosPerHour(
    options?: TranscriptionBillingOptions | null,
): number {
    const quality = getTranscriptionQuality(options)

    if (quality === 'premium') {
        return USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PREMIUM_PER_HOUR
    }

    if (quality === 'standard') {
        return USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_WITH_SPEAKER_ID_PER_HOUR
    }

    return USAGE_LIST_PRICE_MICROS.TRANSCRIPTION_PER_HOUR
}

export function getTranscriptionUsageMicrosForDurationSeconds(
    durationSeconds: number,
    options?: TranscriptionBillingOptions,
): number {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return 0
    }

    const usageMicrosPerHour = getTranscriptionUsageMicrosPerHour(options)
    const billedBlocks = Math.ceil(
        durationSeconds / TRANSCRIPTION_BILLING_INTERVAL_SECONDS,
    )

    return Math.ceil(
        billedBlocks *
            ((usageMicrosPerHour * TRANSCRIPTION_BILLING_INTERVAL_SECONDS) /
                60 /
                60),
    )
}
