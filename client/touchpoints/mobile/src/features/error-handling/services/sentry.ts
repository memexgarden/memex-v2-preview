import type { UserDoc } from '@app/common/features/users/types'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'

export type SentryOperation =
    | {
          type: 'error'
          error: unknown
          context?: string
          errorClass: string
      }
    | { type: 'message'; message: string; context?: string }

type ParsedSentryDsn = {
    storeUrl: string
}

type SentryStackFrame = {
    filename?: string
    function?: string
    lineno?: number
    colno?: number
    in_app?: boolean
}

function createEventId(): string {
    const bytes = new Uint8Array(16)
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes)
    } else {
        for (let i = 0; i < bytes.length; i += 1) {
            bytes[i] = Math.floor(Math.random() * 256)
        }
    }

    return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

function stringifyUnknown(value: unknown): string {
    if (value == null) {
        return String(value)
    }

    try {
        return JSON.stringify(value) ?? String(value)
    } catch {
        return String(value)
    }
}

function parseSentryDsn(dsn: string | undefined): ParsedSentryDsn | null {
    if (!dsn) {
        return null
    }

    try {
        const parsed = new URL(dsn)
        const publicKey = parsed.username
        const projectId = parsed.pathname.split('/').filter(Boolean).at(-1)
        if (!publicKey || !projectId) {
            return null
        }

        const basePath = parsed.pathname
            .split('/')
            .filter(Boolean)
            .slice(0, -1)
            .join('/')
        const pathPrefix = basePath ? `/${basePath}` : ''
        return {
            storeUrl: `${parsed.protocol}//${parsed.host}${pathPrefix}/api/${projectId}/store/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`,
        }
    } catch {
        return null
    }
}

function parseStackFrame(line: string): SentryStackFrame | null {
    const trimmed = line.trim()
    const chromeMatch = /^at (?:(.*?) )?\(?(.+?):(\d+):(\d+)\)?$/.exec(trimmed)
    if (chromeMatch) {
        return {
            function: chromeMatch[1] || undefined,
            filename: chromeMatch[2],
            lineno: Number(chromeMatch[3]),
            colno: Number(chromeMatch[4]),
            in_app: true,
        }
    }

    const hermesMatch = /^(.*?)@(.+?):(\d+):(\d+)$/.exec(trimmed)
    if (hermesMatch) {
        return {
            function: hermesMatch[1] || undefined,
            filename: hermesMatch[2],
            lineno: Number(hermesMatch[3]),
            colno: Number(hermesMatch[4]),
            in_app: true,
        }
    }

    return null
}

function parseStackTrace(error: Error): SentryStackFrame[] {
    return (error.stack ?? '')
        .split('\n')
        .slice(1)
        .map((line) => parseStackFrame(line))
        .filter((frame): frame is SentryStackFrame => frame != null)
        .toReversed()
}

function getErrorDetails(error: unknown): {
    type: string
    value: string
    stacktrace?: { frames: SentryStackFrame[] }
} {
    if (error instanceof Error) {
        const frames = parseStackTrace(error)
        return {
            type: error.name || 'Error',
            value: error.message || String(error),
            stacktrace: frames.length ? { frames } : undefined,
        }
    }

    return {
        type: 'Error',
        value: typeof error === 'string' ? error : stringifyUnknown(error),
    }
}

function getSentryUser(user: UserDoc | null) {
    if (!user) {
        return undefined
    }

    return {
        id: user.id,
        email: user.email,
        username: user.memexHandle ?? user.name ?? undefined,
    }
}

export interface SentryErrorHandlerInterface {
    isEnabled(): boolean
    sendOperation(operation: SentryOperation, user: UserDoc | null): void
}

export class SentryErrorHandler implements SentryErrorHandlerInterface {
    private readonly dsn: ParsedSentryDsn | null

    constructor(
        private readonly deps: {
            dsn: string | undefined
            isProduction: boolean
            fetch: typeof fetch
            logger: LoggerServiceInterface
        },
    ) {
        this.dsn = deps.isProduction ? parseSentryDsn(deps.dsn) : null
    }

    isEnabled(): boolean {
        return this.dsn != null
    }

    sendOperation(operation: SentryOperation, user: UserDoc | null): void {
        const dsn = this.dsn
        if (!dsn) {
            return
        }

        const event =
            operation.type === 'error'
                ? {
                      event_id: createEventId(),
                      timestamp: new Date().toISOString(),
                      platform: 'javascript',
                      level: 'error',
                      exception: {
                          values: [getErrorDetails(operation.error)],
                      },
                      tags: {
                          context: operation.context,
                          'error-class': operation.errorClass,
                      },
                      user: getSentryUser(user),
                  }
                : {
                      event_id: createEventId(),
                      timestamp: new Date().toISOString(),
                      platform: 'javascript',
                      level: 'info',
                      message: operation.message,
                      tags: operation.context
                          ? { context: operation.context }
                          : undefined,
                      user: getSentryUser(user),
                  }

        void this.deps
            .fetch(dsn.storeUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(event),
            })
            .catch((error: unknown) => {
                this.deps.logger.warn('Failed to send a mobile Sentry event', {
                    error,
                })
            })
    }
}
