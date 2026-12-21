export interface LegacyMigrationAuthSession {
    hasUser(): boolean
    signInWithEmail(params: { email: string; password: string }): Promise<void>
    signInWithGoogle(): Promise<void>
    getIdToken(): Promise<string>
}

export interface LegacyMigrationAuthServiceInterface {
    openSession(): Promise<LegacyMigrationAuthSession>
}
