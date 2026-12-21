export type AnnotationFrameMessage = {
    type: string
    [key: string]: unknown
}

export interface AnnotationFrameMessagingServiceInterface {
    setDestination(destination: Window | null): void
    send(
        message: AnnotationFrameMessage,
        fallback?: AnnotationFrameMessage,
    ): void
    subscribe(callback: (message: AnnotationFrameMessage) => void): () => void
}

export class AnnotationFrameMessagingService implements AnnotationFrameMessagingServiceInterface {
    private destination: Window | null = null

    setDestination(destination: Window | null): void {
        this.destination = destination
    }

    send(
        message: AnnotationFrameMessage,
        fallback?: AnnotationFrameMessage,
    ): void {
        if (!this.destination) {
            return
        }

        try {
            try {
                this.destination.postMessage(message, '*')
            } catch (error) {
                if (
                    fallback &&
                    error instanceof DOMException &&
                    error.name === 'DataCloneError'
                ) {
                    this.destination.postMessage(fallback, '*')
                } else {
                    throw error
                }
            }
        } catch (error) {
            console.warn('Unable to report Hypothesis error', error)
        }
    }

    subscribe(callback: (message: AnnotationFrameMessage) => void): () => void {
        const handleMessage = (event: MessageEvent) => {
            if (event.data && typeof event.data === 'object') {
                callback(event.data as AnnotationFrameMessage)
            }
        }
        window.addEventListener('message', handleMessage)
        return () => window.removeEventListener('message', handleMessage)
    }
}
