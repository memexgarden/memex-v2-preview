import type {
    ClaudeLoginServiceInterface,
    ClaudeLoginStatus,
} from '@/features/auth/services/claude-login-types'

/** Browser transport for a single, server-owned Claude login ceremony. */
export class ClaudeLoginService implements ClaudeLoginServiceInterface {
    private login: {
        id: string
        secret: string
    } | null = null
    constructor(private readonly origin: string) {}
    /** Reads the login from the page URL, or from a hash captured elsewhere (the sign-in frame). */
    resume(capturedHash?: string): boolean {
        if (this.login && capturedHash == null) return true
        const hash = new URLSearchParams(
            (capturedHash ?? window.location.hash).slice(1),
        )
        const id = hash.get('claude_login')
        const secret = hash.get('claude_secret')
        if (!id && !secret) return false
        if (capturedHash == null) {
            window.history.replaceState(
                null,
                '',
                window.location.pathname + window.location.search,
            )
        }
        if (
            !/^[A-Za-z0-9_-]{43}$/.test(id ?? '') ||
            !/^[A-Za-z0-9_-]{43}$/.test(secret ?? '')
        ) {
            throw new Error('Claude sign-in is invalid. Please start again.')
        }
        this.login = {
            id: id!,
            secret: secret!,
        }
        return true
    }
    start = () => this.request<ClaudeLoginStatus>('start')
    getStatus = () => this.request<ClaudeLoginStatus>()
    submitCode = (code: string) =>
        this.request<ClaudeLoginStatus>('submit_code', {
            code,
        })
    async complete(): Promise<void> {
        const result = await this.request<{
            redirect: string
        }>('continue')
        window.location.assign(result.redirect)
    }
    async cancel(): Promise<void> {
        try {
            if (this.login) await this.request('cancel')
        } finally {
            this.login = null
        }
    }
    open(url: string): void {
        const destination = new URL(url).origin
        if (
            ![
                'https://claude.com',
                'https://platform.claude.com',
                'https://console.anthropic.com',
            ].includes(destination)
        ) {
            throw new Error('Unexpected Claude sign-in destination')
        }
        window.open(url, '_blank', 'noopener,noreferrer')
    }
    private async request<T>(
        action?: string,
        params: Record<string, string> = {},
    ): Promise<T> {
        if (!this.login) throw new Error('Start Claude sign-in again.')
        const response = await fetch(
            `${this.origin}/identity/claude/login?id=${encodeURIComponent(this.login.id)}`,
            {
                method: action ? 'POST' : 'GET',
                headers: {
                    Authorization: `Bearer ${this.login.secret}`,
                    ...(action
                        ? {
                              'Content-Type':
                                  'application/x-www-form-urlencoded',
                          }
                        : {}),
                },
                body: action
                    ? new URLSearchParams({
                          action,
                          ...params,
                      })
                    : undefined,
                cache: 'no-store',
                signal: AbortSignal.timeout(15_000),
            },
        )
        const data = await response.json()
        if (!response.ok)
            throw new Error(
                data.error_description ||
                    'Claude sign-in failed. Please start again.',
            )
        return data
    }
}
