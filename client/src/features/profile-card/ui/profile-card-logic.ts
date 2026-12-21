import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'

const CLOSE_DELAY_MS = 500
const OPEN_DELAY_MS = 300

let activeProfileCardOverlay: {
    id: symbol
    close: () => void
} | null = null

export interface ProfileCardLogicDependencies {
    userId?: string | null
    cachedProfile: PublicUserProfile | null
    globalLogic: ExtUIContextType['globalLogic']
    errorHandling: ExtUIContextType['bgModules']['errorHandling']
}

interface ProfileCardLogicState {
    isOpen: boolean
    profileState: { userId: string; profile: PublicUserProfile | null } | null
    loadState: TaskState
    loadError: string | null
    targetElement: HTMLSpanElement | null
}

export type ProfileCardLogicDeps = Pick<
    ProfileCardLogicDependencies,
    'globalLogic' | 'errorHandling'
>
export type ProfileCardLogicProps = Omit<
    ProfileCardLogicDependencies,
    keyof ProfileCardLogicDeps
>

export class ProfileCardLogic extends Logic<
    ProfileCardLogicDeps & {
        initialInputs: ProfileCardLogicProps
    },
    ProfileCardLogicState
> {
    private readonly overlayId = Symbol('profile-card')
    private openTimeoutId: number | null = null
    private closeTimeoutId: number | null = null
    private profileLoadRequestId = 0

    constructor(
        deps: ProfileCardLogicDeps & { initialInputs: ProfileCardLogicProps },
    ) {
        super({
            deps,
            initialState: {
                isOpen: false,
                profileState: null,
                loadState: 'pristine',
                loadError: null,
                targetElement: null,
            },
        })
    }

    get normalizedUserId(): string | null {
        return this.currentInputs.userId?.trim() || null
    }

    protected onInputsChange(previous: ProfileCardLogicProps): void {
        const userChanged = previous.userId !== this.currentInputs.userId
        const cachedProfileChanged =
            previous.cachedProfile !== this.currentInputs.cachedProfile

        if (userChanged || cachedProfileChanged) {
            this.profileLoadRequestId += 1
            if (this.state.isOpen) {
                void this.loadProfile()
            }
        }
    }

    setTargetElement = (element: HTMLSpanElement | null): void => {
        this.setState({ targetElement: element })
    }

    scheduleOpen = (): void => {
        if (!this.normalizedUserId) {
            return
        }

        this.clearPendingOpen()
        this.clearPendingClose()
        this.openTimeoutId = window.setTimeout(() => {
            this.openTimeoutId = null
            this.openCard()
        }, OPEN_DELAY_MS)
    }

    scheduleClose = (): void => {
        this.clearPendingOpen()
        this.clearPendingClose()
        this.closeTimeoutId = window.setTimeout(() => {
            this.closeTimeoutId = null
            this.closeCard()
        }, CLOSE_DELAY_MS)
    }

    closeCard = (): void => {
        if (activeProfileCardOverlay?.id === this.overlayId) {
            activeProfileCardOverlay = null
        }

        this.profileLoadRequestId += 1
        this.clearPendingOpen()
        this.clearPendingClose()
        this.setState({ isOpen: false, loadState: 'pristine', loadError: null })
    }

    handleSurfaceElementChange = (element: HTMLElement | null): void => {
        if (!element) {
            return
        }
        element.onmouseenter = this.clearPendingClose
        element.onmouseleave = this.closeCard
    }

    private disconnectProfileCard(): void {
        this.profileLoadRequestId += 1
        this.clearPendingOpen()
        this.clearPendingClose()
        if (activeProfileCardOverlay?.id === this.overlayId) {
            activeProfileCardOverlay = null
        }
    }

    protected async onCleanup(): Promise<void> {
        this.disconnectProfileCard()
    }

    private openCard(): void {
        const userId = this.normalizedUserId
        if (!userId) {
            return
        }

        this.clearPendingClose()
        if (activeProfileCardOverlay?.id !== this.overlayId) {
            activeProfileCardOverlay?.close()
            activeProfileCardOverlay = {
                id: this.overlayId,
                close: this.closeCard,
            }
        }

        this.setState({ isOpen: true })
        void this.loadProfile()
    }

    private async loadProfile(): Promise<void> {
        const userId = this.normalizedUserId
        if (!this.state.isOpen || !userId || this.currentInputs.cachedProfile) {
            return
        }

        const requestId = ++this.profileLoadRequestId
        this.setState({ loadState: 'running', loadError: null })
        try {
            const profile =
                await this.deps.globalLogic.loadPublicUserProfileById(userId)
            if (
                this.signal.aborted ||
                requestId !== this.profileLoadRequestId
            ) {
                return
            }
            this.setState({
                profileState: { userId, profile: profile ?? null },
                loadState: 'success',
            })
        } catch (error) {
            this.deps.errorHandling.events.emitDetached({
                type: 'captureError',
                error:
                    error instanceof Error ? error : new Error(String(error)),
                options: {
                    context: 'profile-card:load-profile',
                    errorClass: 'red',
                },
            })
            if (
                this.signal.aborted ||
                requestId !== this.profileLoadRequestId
            ) {
                return
            }
            this.setState({
                profileState: { userId, profile: null },
                loadState: 'error',
                loadError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    private clearPendingOpen = (): void => {
        if (this.openTimeoutId == null) {
            return
        }
        window.clearTimeout(this.openTimeoutId)
        this.openTimeoutId = null
    }

    private clearPendingClose = (): void => {
        if (this.closeTimeoutId == null) {
            return
        }
        window.clearTimeout(this.closeTimeoutId)
        this.closeTimeoutId = null
    }
}
