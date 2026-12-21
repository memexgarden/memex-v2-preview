import type {
    AuthServiceInterface,
    AuthSessionPayload,
    AuthUser,
} from './types'

export interface MockUser {
    uid: string
    isAnonymous: boolean
    email: string | null
    displayName: string | null
    photoURL: string | null
    created_at: string | null
}

export class TestAuthService implements AuthServiceInterface {
    private currentUser: AuthUser | null = null
    private authStateListeners: Array<(user: AuthUser | null) => void> = []

    authStateReady: AuthServiceInterface['authStateReady'] = async () => {
        return Promise.resolve()
    }

    setCurrentUser(mockUser: MockUser | null): void {
        this.currentUser = mockUser
        this.authStateListeners.forEach((listener) => {
            listener(this.currentUser)
        })
    }

    getCurrentUser: AuthServiceInterface['getCurrentUser'] = async () => {
        return this.currentUser
    }

    onAuthStateChanged: AuthServiceInterface['onAuthStateChanged'] = (cb) => {
        this.authStateListeners.push(cb)
        cb(this.currentUser)

        return () => {
            const index = this.authStateListeners.indexOf(cb)
            if (index > -1) {
                this.authStateListeners.splice(index, 1)
            }
        }
    }

    authWithEmailAndPassword: AuthServiceInterface['authWithEmailAndPassword'] =
        async (email) => {
            const mockUser: MockUser = {
                uid: email,
                isAnonymous: false,
                email,
                displayName: null,
                photoURL: null,
                created_at: new Date().toISOString(),
            }

            this.setCurrentUser(mockUser)

            return mockUser
        }

    loginWithOAuth: AuthServiceInterface['loginWithOAuth'] = async (
        providerId,
    ) => {
        const mockUser: MockUser = {
            uid: `mock-uid-${providerId}-${Date.now()}`,
            isAnonymous: false,
            email: 'mock@example.com',
            displayName: 'Mock User',
            photoURL: null,
            created_at: new Date().toISOString(),
        }

        this.setCurrentUser(mockUser)

        return mockUser
    }

    fetchSignInMethodsForEmail: AuthServiceInterface['fetchSignInMethodsForEmail'] =
        async (email) => {
            return []
        }

    sendPasswordResetEmail: AuthServiceInterface['sendPasswordResetEmail'] =
        async (email) => {}

    updatePassword: AuthServiceInterface['updatePassword'] = async (
        _password,
    ) => {}

    updateEmail: AuthServiceInterface['updateEmail'] = async (email) => {
        if (!this.currentUser) {
            return
        }

        this.setCurrentUser({
            ...this.currentUser,
            email,
            isAnonymous: false,
        })
    }

    convertAnonymousUserWithEmailAndPassword: AuthServiceInterface['convertAnonymousUserWithEmailAndPassword'] =
        async (email) => {
            if (!this.currentUser) {
                throw new Error('No current user')
            }

            const convertedUser = {
                ...this.currentUser,
                email,
                isAnonymous: false,
            }
            this.setCurrentUser(convertedUser)
            return convertedUser
        }

    signOut: AuthServiceInterface['signOut'] = async () => {
        this.setCurrentUser(null)
    }

    signInWithOAuth: AuthServiceInterface['signInWithOAuth'] = async (
        providerId,
    ) => {
        await this.loginWithOAuth(providerId, {
            accessToken: 'mock-token',
            refreshToken: 'mock-refresh-token',
            expiresAt: null,
            tokenType: 'bearer',
            providerToken: null,
            providerRefreshToken: null,
        })
    }

    linkOAuthIdentity: AuthServiceInterface['linkOAuthIdentity'] = async (
        providerId,
    ) => {
        await this.loginWithOAuth(providerId, {
            accessToken: 'mock-token',
            refreshToken: 'mock-refresh-token',
            expiresAt: null,
            tokenType: 'bearer',
            providerToken: null,
            providerRefreshToken: null,
        })
    }

    completeOAuthFromCallbackUrl: AuthServiceInterface['completeOAuthFromCallbackUrl'] =
        async (_callbackUrl) => {
            return {
                accessToken: 'mock-access-token',
                refreshToken: 'mock-refresh-token',
                expiresAt: null,
                tokenType: 'bearer',
                providerToken: null,
                providerRefreshToken: null,
                providerId: null,
            }
        }

    refreshIdToken: AuthServiceInterface['refreshIdToken'] = async () => {
        return {
            accessToken: 'mock-access-token',
            refreshToken: 'mock-refresh-token',
            expiresAt: null,
            tokenType: 'bearer',
            providerToken: null,
            providerRefreshToken: null,
        }
    }

    async loginWithCustomToken(session: AuthSessionPayload): Promise<AuthUser> {
        return {
            uid: 'mock-uid',
            isAnonymous: false,
            email: null,
            displayName: null,
            photoURL: null,
            created_at: new Date().toISOString(),
        }
    }

    signInAnonymously: AuthServiceInterface['signInAnonymously'] = async () => {
        return {
            uid: 'mock-anonymous-uid',
            isAnonymous: true,
            email: null,
            displayName: null,
            photoURL: null,
            created_at: new Date().toISOString(),
        }
    }
    async deleteCurrentUser(): Promise<void> {
        this.setCurrentUser(null)
    }

    async setPersistence(
        persistence: 'local' | 'session' | 'memory',
    ): Promise<void> {}
}
