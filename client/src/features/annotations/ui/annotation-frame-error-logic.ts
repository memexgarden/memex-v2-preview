import { Logic } from '@app/common/features/core/logic/logic'
import type { AnnotationFrameMessagingServiceInterface } from '../services/annotation-frame-messaging-service'

type ErrorData = {
    message: string
    stack?: string
}

function serializeError(error: Error | unknown): ErrorData {
    if (!(error instanceof Error)) {
        return { message: String(error), stack: undefined }
    }

    return {
        message: error.message,
        stack: error.stack,
    }
}

function deserializeError(data: ErrorData): Error {
    const error = new Error(data.message)
    error.stack = data.stack
    return error
}

type AnnotationFrameErrorLogicDependencies = {
    frameMessaging: AnnotationFrameMessagingServiceInterface
}

export class AnnotationFrameErrorLogic extends Logic<
    AnnotationFrameErrorLogicDependencies,
    Record<string, never>
> {
    constructor(deps: AnnotationFrameErrorLogicDependencies) {
        super({ deps, initialState: {} })
    }

    captureErrors<Result, Args = unknown>(
        callback: (...args: Args[]) => Result,
        context: string,
    ): (...args: Args[]) => Result {
        return (...args) => {
            try {
                return callback(...args)
            } catch (error) {
                this.sendError(error, context)
                throw error
            }
        }
    }

    sendError(error: unknown, context: string): void {
        const data = {
            type: 'hypothesis-error',
            error: error instanceof Error ? error : serializeError(error),
            context,
        }
        this.deps.frameMessaging.send(data, {
            ...data,
            error: serializeError(data.error),
        })
    }

    handleErrorsInFrames(
        callback: (error: unknown, context: string) => void,
    ): () => void {
        return this.deps.frameMessaging.subscribe((data) => {
            if (data.type !== 'hypothesis-error') {
                return
            }

            const { context, error } = data
            callback(
                error instanceof Error
                    ? error
                    : deserializeError(error as ErrorData),
                context as string,
            )
        })
    }

    sendErrorsTo(destination: Window | null): void {
        this.deps.frameMessaging.setDestination(destination)
    }
}
