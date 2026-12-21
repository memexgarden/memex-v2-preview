import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { LegacyMigrationAuthSession } from '../types'
import type { CloudFunctionMap } from '@app/common/features/cloud-functions/services/types'
import type {
    LegacyMigrationPreflight,
    SelfServeMigrationStatus,
} from '@app/common/features/user-data-migration/types'
import {
    clearV1MigrationStarted,
    markV1MigrationStarted,
} from '../local-storage'

export type MigrationWizardStep =
    | 'loading'
    | 'v1-auth'
    | 'v1-checking'
    | 'v2-auth'
    | 'v2-correction'
    | 'starting'
    | 'confirmation'
    | 'error'

export interface MigrationWizardState {
    step: MigrationWizardStep
    email: string
    password: string
    v1Preflight: LegacyMigrationPreflight | null
    migrationStatus: SelfServeMigrationStatus | null
    transitionState: TaskState
    transitionError: string | null
}

export interface MigrationWizardLogicDeps extends ExtUIContextType {
    navigate: (path: string, options?: { replace?: boolean }) => void
}

function normalizeError(error: unknown): string {
    if (error instanceof Error) {
        return error.message
            .replace(/^Firebase:\s*/i, '')
            .replace(/\s*\(auth\/[\w-]+\)\.?$/i, '')
    }
    return 'Something went wrong. Please try again.'
}

function getStatusResult(
    result: CloudFunctionMap['self-serve-user-data-migration']['output'],
): SelfServeMigrationStatus | null {
    if (result && typeof result === 'object' && 'status' in result) {
        return (result as { status: SelfServeMigrationStatus | null }).status
    }
    return null
}

type MigrationWizardIdentity = Pick<
    MigrationWizardLogicDeps,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>
type MigrationWizardProps = Omit<
    MigrationWizardLogicDeps,
    keyof MigrationWizardIdentity | 'globalState'
>

export class MigrationWizardLogic extends Logic<
    MigrationWizardIdentity & {
        initialInputs: MigrationWizardProps
    },
    MigrationWizardState
> {
    private legacyAuthSession: LegacyMigrationAuthSession | null = null

    constructor(
        deps: MigrationWizardIdentity & { initialInputs: MigrationWizardProps },
    ) {
        super({
            deps,
            initialState: {
                step: 'loading',
                email: '',
                password: '',
                v1Preflight: null,
                migrationStatus: null,
                transitionState: 'pristine',
                transitionError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.bootstrap()
    }

    private async bootstrap(): Promise<void> {
        const signal = this.signal
        await this.executeTask('transition', async () => {
            try {
                await this.deps.bgModules.auth
                    .waitForSync()
                    .catch(() => undefined)
                if (signal.aborted) return
                const v2User =
                    await this.deps.bgModules.auth.getCurrentAuthUser()
                if (signal.aborted) return
                if (v2User) {
                    const existingStatus = await this.readStatus(signal)
                    if (signal.aborted) return
                    if (existingStatus) {
                        await this.navigateToProduct(signal)
                        return
                    }
                    clearV1MigrationStarted()
                }

                const auth = await this.getLegacyAuthSession()
                if (signal.aborted) return
                if (auth.hasUser()) {
                    await this.handleVerifiedV1Session(signal)
                    return
                }
                this.setState({ step: 'v1-auth' })
            } catch (error) {
                if (signal.aborted) return
                this.setState({
                    step: 'error',
                })
                this.captureTransitionError(error)
                throw new Error(normalizeError(error))
            }
        })
    }

    private captureTransitionError(error: unknown): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'user-data-migration:transition',
                errorClass: 'yellow',
            },
        })
    }

    setEmail = (email: string): void => this.setState({ email })
    setPassword = (password: string): void => this.setState({ password })

    private async getLegacyAuthSession(): Promise<LegacyMigrationAuthSession> {
        if (this.legacyAuthSession) {
            return this.legacyAuthSession
        }

        const session =
            await this.deps.services.legacyMigrationAuth.openSession()
        this.legacyAuthSession = session
        return session
    }

    signInV1WithEmail = async (): Promise<void> => {
        if (!this.state.email.trim() || !this.state.password) {
            this.setState({
                transitionError:
                    'Enter the email and password for your V1 account.',
            })
            return
        }
        const signal = this.signal
        await this.executeTask('transition', async () => {
            this.setState({ step: 'v1-checking' })
            try {
                const auth = await this.getLegacyAuthSession()
                await auth.signInWithEmail({
                    email: this.state.email.trim(),
                    password: this.state.password,
                })
                if (signal.aborted) return
                await this.handleVerifiedV1Session(signal)
            } catch (error) {
                if (signal.aborted) return
                this.setState({
                    step: 'v1-auth',
                })
                this.captureTransitionError(error)
                throw new Error(normalizeError(error))
            }
        })
    }

    signInV1WithGoogle = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask('transition', async () => {
            this.setState({ step: 'v1-checking' })
            try {
                const auth = await this.getLegacyAuthSession()
                await auth.signInWithGoogle()
                if (signal.aborted) return
                await this.handleVerifiedV1Session(signal)
            } catch (error) {
                if (signal.aborted) return
                this.setState({
                    step: 'v1-auth',
                })
                this.captureTransitionError(error)
                throw new Error(normalizeError(error))
            }
        })
    }

    private async getFirebaseIdToken(): Promise<string> {
        const auth = await this.getLegacyAuthSession()
        return auth.getIdToken()
    }

    private async handleVerifiedV1Session(signal: AbortSignal): Promise<void> {
        this.setState({ step: 'v1-checking', transitionError: null })
        const auth = await this.getLegacyAuthSession()
        if (signal.aborted) return
        const firebaseIdToken = await auth.getIdToken()
        if (signal.aborted) return
        const result =
            await this.deps.bgModules.auth.preflightSelfServeMigration({
                firebaseIdToken,
            })
        if (signal.aborted) return
        if (!('preflight' in result)) {
            throw new Error(
                'V1 account verification returned an invalid result.',
            )
        }

        this.setState({ v1Preflight: result.preflight })
        const v2User = await this.deps.bgModules.auth.getCurrentAuthUser()
        if (signal.aborted) return
        if (!v2User) {
            this.setState({ step: 'v2-auth' })
            return
        }
        await this.startMigration(signal)
    }

    handleV2AuthSuccess = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask('transition', async () => {
            this.setState({ step: 'starting' })
            try {
                await this.deps.bgModules.auth.hydrateCurrentUserProfile()
                await this.startMigration(signal)
            } catch (error) {
                this.setState({
                    step: 'error',
                })
                this.captureTransitionError(error)
                throw new Error(normalizeError(error))
            }
        })
    }

    private async startMigration(signal: AbortSignal): Promise<void> {
        this.setState({ step: 'starting', transitionError: null })
        const firebaseIdToken = await this.getFirebaseIdToken()
        const result = await this.deps.bgModules.auth.startSelfServeMigration({
            firebaseIdToken,
        })
        if (!('status' in result)) {
            throw new Error('Migration start returned an invalid result.')
        }
        if (result.conflict === 'legacy_already_linked') {
            if (signal.aborted) return
            this.setState({ step: 'v2-correction', migrationStatus: null })
            return
        }
        if (result.conflict === 'destination_already_linked') {
            if (signal.aborted) return
            await this.navigateToProduct(signal)
            return
        }
        if (!result.status) {
            throw new Error('Migration start did not return a migration run.')
        }
        markV1MigrationStarted(result.status)
        if (signal.aborted) return
        this.setState({ step: 'confirmation', migrationStatus: result.status })
    }

    signOutWrongV2Account = async (): Promise<void> => {
        await this.executeTask('transition', async () => {
            this.setState({ step: 'starting' })
            try {
                await this.deps.bgModules.auth.signOut()
                this.deps.globalLogic.clearWebsiteAuthentication()
                this.setState({ step: 'v2-auth' })
            } catch (error) {
                this.setState({
                    step: 'v2-correction',
                })
                this.captureTransitionError(error)
                throw new Error(normalizeError(error))
            }
        })
    }

    private async readStatus(
        signal: AbortSignal,
    ): Promise<SelfServeMigrationStatus | null> {
        const result =
            await this.deps.bgModules.auth.getSelfServeMigrationStatus()
        if (signal.aborted) return null
        const status = getStatusResult(result)
        if (status) {
            markV1MigrationStarted(status)
        } else {
            clearV1MigrationStarted()
        }
        return status
    }

    continueToProduct = async (): Promise<void> => {
        const signal = this.signal
        let failure: { error: unknown } | undefined
        await this.executeTask('transition', async () => {
            try {
                await this.navigateToProduct(signal)
            } catch (error) {
                this.captureTransitionError(error)
                failure = { error }
                throw error
            }
        })
        if (failure) throw failure.error
    }

    private async navigateToProduct(signal: AbortSignal): Promise<void> {
        const user = await this.deps.bgModules.auth.getCurrentUser(false, {
            refreshIfStale: true,
        })
        if (signal.aborted) return
        const nextPath =
            user?.onboardingPath?.status === 'in_progress'
                ? '/get-started'
                : '/dashboard'
        this.currentInputs.navigate(nextPath, { replace: true })
    }

    retry = (): void => {
        if (this.state.transitionState === 'running') return
        this.setState({ step: 'loading', transitionError: null })
        void this.bootstrap()
    }
}
