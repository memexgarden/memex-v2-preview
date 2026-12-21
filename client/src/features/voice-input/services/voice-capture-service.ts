export interface VoiceCaptureSample {
    amplitude: number
    durationMs: number
}
export class VoiceCaptureBusyError extends Error {
    constructor() {
        super('Another recording is already in progress.')
    }
}

export interface VoiceCaptureServiceInterface {
    hasMicrophoneAccess(): boolean
    hasRecordingSupport(): boolean
    start(params: {
        sampleIntervalMs: number
        onSample: (sample: VoiceCaptureSample) => void
        signal?: AbortSignal
    }): Promise<void>
    stop(): Promise<Blob>
    release(): void
}
export class VoiceCaptureService implements VoiceCaptureServiceInterface {
    private stream: MediaStream | null = null
    private audioContext: AudioContext | null = null
    private recorder: MediaRecorder | null = null
    private animationFrame: number | null = null
    private chunks: BlobPart[] = []
    private starting = false
    hasMicrophoneAccess(): boolean {
        return navigator.mediaDevices?.getUserMedia != null
    }
    hasRecordingSupport(): boolean {
        return typeof MediaRecorder !== 'undefined'
    }
    async start(params: {
        sampleIntervalMs: number
        onSample: (sample: VoiceCaptureSample) => void
        signal?: AbortSignal
    }): Promise<void> {
        params.signal?.throwIfAborted()
        if (this.starting || this.stream != null) {
            throw new VoiceCaptureBusyError()
        }
        this.starting = true
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: true,
            })
            this.stream = stream
            params.signal?.throwIfAborted()
            const recorder = new MediaRecorder(stream)
            const audioContext = new AudioContext()
            this.audioContext = audioContext
            const analyser = audioContext.createAnalyser()
            analyser.fftSize = 64
            audioContext.createMediaStreamSource(stream).connect(analyser)
            this.recorder = recorder
            const chunks: BlobPart[] = []
            this.chunks = chunks
            const bins = new Uint8Array(analyser.frequencyBinCount)
            const recordingStartedAt = performance.now()
            let lastSampleAt = 0
            const updateWaveform = (): void => {
                analyser.getByteFrequencyData(bins)
                const now = performance.now()
                if (now - lastSampleAt >= params.sampleIntervalMs) {
                    params.onSample({
                        amplitude:
                            bins.reduce((sum, value) => sum + value, 0) /
                            (bins.length * 255),
                        durationMs: now - recordingStartedAt,
                    })
                    lastSampleAt = now
                }
                this.animationFrame = requestAnimationFrame(updateWaveform)
            }
            recorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    chunks.push(event.data)
                }
            }
            updateWaveform()
            recorder.start()
        } catch (error) {
            this.release()
            throw error
        } finally {
            this.starting = false
        }
    }
    async stop(): Promise<Blob> {
        const recorder = this.recorder
        if (recorder == null) {
            throw new Error('Audio recording was not initialized.')
        }
        if (recorder.state === 'inactive') {
            throw new Error('Audio recording stopped unexpectedly.')
        }
        this.stopWaveform()
        const mimeType = recorder.mimeType || 'audio/webm'
        const chunks = this.chunks
        const recording = new Promise<Blob>((resolve, reject) => {
            recorder.addEventListener(
                'stop',
                () =>
                    resolve(
                        new Blob(chunks, {
                            type: mimeType,
                        }),
                    ),
                {
                    once: true,
                },
            )
            recorder.addEventListener(
                'error',
                () => reject(new Error('Audio recording failed.')),
                {
                    once: true,
                },
            )
        })
        recorder.stop()
        return recording
    }
    release(): void {
        const recorder = this.recorder
        if (recorder != null && recorder.state !== 'inactive') {
            recorder.stop()
        }
        this.stopWaveform()
        this.stream?.getTracks().forEach((track) => track.stop())
        void this.audioContext?.close()
        this.stream = null
        this.audioContext = null
        this.recorder = null
        this.chunks = []
    }
    private stopWaveform(): void {
        if (this.animationFrame != null) {
            cancelAnimationFrame(this.animationFrame)
        }
        this.animationFrame = null
    }
}
