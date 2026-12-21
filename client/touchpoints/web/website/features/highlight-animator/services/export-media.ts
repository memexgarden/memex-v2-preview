const VIDEO_EXPORT_MIME_TYPES: Record<'webm' | 'mp4', string[]> = {
    webm: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
    mp4: ['video/mp4;codecs=avc1.42E01E', 'video/mp4'],
}
export interface HighlightExportMediaServiceInterface {
    getSupportedVideoMimeType(format: 'webm' | 'mp4'): string | null
    loadImage(dataUrl: string): Promise<HTMLImageElement>
    recordCanvas(params: {
        canvas: HTMLCanvasElement
        mimeType: string
        fps: number
        durationMs: number
        drawFrame: (progress: number) => Promise<void>
    }): Promise<Blob>
}
export class HighlightExportMediaService implements HighlightExportMediaServiceInterface {
    getSupportedVideoMimeType(format: 'webm' | 'mp4'): string | null {
        if (typeof MediaRecorder === 'undefined') {
            return null
        }
        return (
            VIDEO_EXPORT_MIME_TYPES[format].find((mimeType) =>
                MediaRecorder.isTypeSupported(mimeType),
            ) ?? null
        )
    }
    loadImage(dataUrl: string): Promise<HTMLImageElement> {
        const image = new Image()
        image.decoding = 'async'
        return new Promise((resolve, reject) => {
            image.onload = () => resolve(image)
            image.onerror = () =>
                reject(new Error('Could not load page frame.'))
            image.src = dataUrl
        })
    }
    async recordCanvas(params: {
        canvas: HTMLCanvasElement
        mimeType: string
        fps: number
        durationMs: number
        drawFrame: (progress: number) => Promise<void>
    }): Promise<Blob> {
        await params.drawFrame(0)
        const stream = params.canvas.captureStream(params.fps)
        let recorder: MediaRecorder | undefined
        let frameTimer: number | undefined
        try {
            const activeRecorder = new MediaRecorder(stream, {
                mimeType: params.mimeType,
            })
            recorder = activeRecorder
            const chunks: BlobPart[] = []
            const frameCount = Math.max(
                1,
                Math.round((params.durationMs / 1000) * params.fps),
            )
            const frameIntervalMs = params.durationMs / frameCount
            activeRecorder.addEventListener('dataavailable', (event) => {
                if (event.data.size > 0) {
                    chunks.push(event.data)
                }
            })
            return await new Promise<Blob>((resolve, reject) => {
                activeRecorder.addEventListener('stop', () => {
                    resolve(new Blob(chunks, { type: params.mimeType }))
                })
                activeRecorder.addEventListener('error', (event) => {
                    reject(new Error('Video export failed.', { cause: event }))
                })
                activeRecorder.start()
                const startedAt = performance.now()
                const scheduleFrame = (frameIndex: number) => {
                    const delay =
                        startedAt +
                        frameIndex * frameIntervalMs -
                        performance.now()
                    frameTimer = window.setTimeout(async () => {
                        if (activeRecorder.state === 'inactive') return
                        try {
                            await params.drawFrame(frameIndex / frameCount)
                            if (activeRecorder.state !== 'recording') return
                            if (frameIndex === frameCount) {
                                activeRecorder.stop()
                            } else {
                                scheduleFrame(frameIndex + 1)
                            }
                        } catch (error) {
                            reject(error)
                        }
                    }, delay)
                }
                scheduleFrame(1)
            })
        } finally {
            window.clearTimeout(frameTimer)
            try {
                if (recorder && recorder.state !== 'inactive') recorder.stop()
            } finally {
                stream.getTracks().forEach((track) => track.stop())
            }
        }
    }
}
