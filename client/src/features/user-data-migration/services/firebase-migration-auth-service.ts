import type {
    LegacyMigrationAuthServiceInterface,
    LegacyMigrationAuthSession,
} from '../types'

const MEMEX_V1_FIREBASE_PROJECT_ID = 'worldbrain-1057'

export class FirebaseMigrationAuthService implements LegacyMigrationAuthServiceInterface {
    constructor(
        private readonly config: {
            apiKey: string | undefined
            authDomain: string | undefined
            projectId: string | undefined
        },
    ) {}

    async openSession(): Promise<LegacyMigrationAuthSession> {
        const [firebaseApp, firebaseAuth] = await Promise.all([
            import('firebase/app'),
            import('firebase/auth'),
        ])
        const config = this.config
        if (!config.apiKey || !config.authDomain || !config.projectId) {
            throw new Error('V1 login is not configured for this environment.')
        }
        if (config.projectId !== MEMEX_V1_FIREBASE_PROJECT_ID) {
            throw new Error(
                `V1 login must use Firebase project ${MEMEX_V1_FIREBASE_PROJECT_ID}.`,
            )
        }

        const appName = 'memex-v1-migration'
        const app =
            firebaseApp
                .getApps()
                .find((candidate) => candidate.name === appName) ??
            firebaseApp.initializeApp(config, appName)
        const auth = firebaseAuth.getAuth(app)
        await firebaseAuth.setPersistence(
            auth,
            firebaseAuth.browserLocalPersistence,
        )

        return {
            hasUser: () => auth.currentUser != null,
            async signInWithEmail({ email, password }) {
                await firebaseAuth.signInWithEmailAndPassword(
                    auth,
                    email,
                    password,
                )
            },
            async signInWithGoogle() {
                const provider = new firebaseAuth.GoogleAuthProvider()
                await firebaseAuth.signInWithPopup(auth, provider)
            },
            async getIdToken() {
                if (!auth.currentUser) {
                    throw new Error('Your V1 session expired. Sign in again.')
                }
                return auth.currentUser.getIdToken(true)
            },
        }
    }
}
