export interface ChatgptIdentity {
    subject: string
    email: string | null
    emailVerified: boolean
    name: string | null
}

export interface ChatgptIdentityServiceInterface {
    verifyFreshLogin(
        credential: string,
        startedAt: number,
    ): Promise<ChatgptIdentity>
}

export interface ClaudeIdentity {
    subject: string
    email: string | null
    emailVerified: boolean
    name: string | null
}

export interface ClaudeIdentityServiceInterface {
    verifyFreshLogin(credential: string): Promise<ClaudeIdentity>
}

export interface GrokIdentity {
    subject: string
    email: string | null
    emailVerified: boolean
    name: string | null
}

export interface GrokIdentityServiceInterface {
    verifyFreshLogin(credential: string): Promise<GrokIdentity>
}
