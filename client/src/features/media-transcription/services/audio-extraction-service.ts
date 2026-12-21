import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { VideoMetadata } from '@app/common/features/media-transcription/types'
import { extractTwitterVideoMediaEntries } from '@app/common/features/twitter/utils/media'
import type { UIServicesDeps } from '@/services/content-script/types'

import type { AudioExtractionServiceInterface } from './types'

export class AudioExtractionService implements AudioExtractionServiceInterface {
    constructor(
        private deps: Pick<UIServicesDeps, 'bgModules'> & {
            logger: LoggerServiceInterface
        },
    ) {}

    /**
     * Returns a media URL the server can fetch and transcribe, or null when the
     * video only has a page-local `blob:` source.
     */
    async getServerTranscriptionUrl(
        videoElement: HTMLVideoElement,
        metadata?: VideoMetadata,
    ): Promise<string | null> {
        // Twitter plays videos from MSE `blob:` URLs; the tweet carries the MP4 URL.
        if (metadata?.host_content_type === 'twitter-tweet') {
            try {
                const tweetId = metadata.host_content_id.split(':').pop()
                if (tweetId) {
                    const tweetData =
                        await this.deps.bgModules.twitter.fetchTweetById(
                            tweetId,
                        )
                    const video = tweetData
                        ? extractTwitterVideoMediaEntries(tweetData)[0]
                        : undefined
                    const transcriptSourceUrl = video?.original_url

                    if (transcriptSourceUrl) {
                        return transcriptSourceUrl
                    }
                }
            } catch (error) {
                this.deps.logger.warn('Failed to fetch Twitter video URL', {
                    error,
                })
            }
        }

        const url = videoElement.currentSrc || videoElement.src
        return url && !url.startsWith('blob:') ? url : null
    }

    /**
     * Decodes a page-local `blob:` video source to WAV. Only for sources the
     * server cannot fetch; remote URLs go through getServerTranscriptionUrl.
     */
    async extractAudioFromVideo(
        videoElement: HTMLVideoElement,
        options?: { signal?: AbortSignal },
    ): Promise<{
        audioBlob: Blob
        duration: number
    }> {
        const signal = options?.signal
        signal?.throwIfAborted()

        const hasPermission =
            await this.deps.bgModules.permissions.hasFullPageAccess()
        signal?.throwIfAborted()

        if (!hasPermission) {
            await this.deps.bgModules.webExtension.openOptionsPage({
                queryParameters: {
                    request_permissions: 'video-transcription',
                },
            })
            throw new Error(
                'Memex needs permission to access websites to transcribe videos. A new tab has been opened to grant this permission.',
            )
        }

        const url = videoElement.currentSrc || videoElement.src

        if (!url) {
            throw new Error('No video source found')
        }
        if (!url.startsWith('blob:')) {
            throw new Error(
                'Only blob: video sources are extracted in the browser',
            )
        }

        try {
            // Blob URLs are page-local, so fetch them in the content script origin
            const response = await (signal
                ? fetch(url, { signal })
                : fetch(url))
            signal?.throwIfAborted()
            if (!response.ok) {
                throw new Error(
                    `Failed to fetch URL in content script: ${response.statusText}`,
                )
            }
            const blob = await response.blob()
            signal?.throwIfAborted()
            const arrayBuffer = await blob.arrayBuffer()
            signal?.throwIfAborted()

            // 2. Decode the audio track to PCM
            const audioContext = new AudioContext()
            const audioBuffer = await audioContext
                .decodeAudioData(arrayBuffer)
                .finally(() => audioContext.close())
            signal?.throwIfAborted()

            // 3. Downsample to 16kHz Mono (Ideal for transcription & memory safety)
            const targetSampleRate = 16000
            const offlineCtx = new OfflineAudioContext(
                1, // Mono
                audioBuffer.duration * targetSampleRate,
                targetSampleRate,
            )

            const source = offlineCtx.createBufferSource()
            source.buffer = audioBuffer
            source.connect(offlineCtx.destination)
            source.start()

            const renderedBuffer = await offlineCtx.startRendering()
            signal?.throwIfAborted()

            const audioBlob = this.audioBufferToWav(renderedBuffer)

            return {
                audioBlob,
                duration: audioBuffer.duration,
            }
        } catch (error) {
            signal?.throwIfAborted()
            throw new Error(
                `Audio extraction failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
            )
        }
    }

    private audioBufferToWav(buffer: AudioBuffer): Blob {
        const numChannels = buffer.numberOfChannels
        const sampleRate = buffer.sampleRate
        const format = 1 // PCM
        const bitDepth = 16

        const bytesPerSample = bitDepth / 8
        const blockAlign = numChannels * bytesPerSample

        const dataLength = buffer.length * blockAlign
        const headerLength = 44
        const totalLength = headerLength + dataLength

        const arrayBuffer = new ArrayBuffer(totalLength)
        const view = new DataView(arrayBuffer)

        const writeString = (
            view: DataView,
            offset: number,
            string: string,
        ) => {
            for (let i = 0; i < string.length; i++) {
                view.setUint8(offset + i, string.charCodeAt(i))
            }
        }

        writeString(view, 0, 'RIFF')
        /* file length */
        view.setUint32(4, totalLength - 8, true)
        /* RIFF type */
        writeString(view, 8, 'WAVE')
        /* format chunk identifier */
        writeString(view, 12, 'fmt ')
        /* format chunk length */
        view.setUint32(16, 16, true)
        /* sample format (raw) */
        view.setUint16(20, format, true)
        view.setUint16(22, numChannels, true)
        view.setUint32(24, sampleRate, true)
        /* byte rate (sample rate * block align) */
        view.setUint32(28, sampleRate * blockAlign, true)
        view.setUint16(32, blockAlign, true)
        view.setUint16(34, bitDepth, true)
        /* data chunk identifier */
        writeString(view, 36, 'data')
        view.setUint32(40, dataLength, true)

        // Write PCM samples
        const channelData = buffer.getChannelData(0)
        let offset = 44
        for (let i = 0; i < channelData.length; i++) {
            const sample = Math.max(-1, Math.min(1, channelData[i]))
            view.setInt16(
                offset,
                sample < 0 ? sample * 0x8000 : sample * 0x7fff,
                true,
            )
            offset += 2
        }

        return new Blob([arrayBuffer], { type: 'audio/wav' })
    }
}
