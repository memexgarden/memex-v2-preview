import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { PublicUserProfile } from '../../../../../../../common/src/features/users/cloud-functions/types'

const OPEN_DELAY_MS = 200
const CLOSE_DELAY_MS = 500

export interface UserProfileIdentityLogicDependencies {
    userId: string
    enablePopup: boolean
    cachedProfile: PublicUserProfile | null
    requestProfile?: (userId: string) => Promise<PublicUserProfile | null>
}

export interface UserProfileIdentityLogicState {
    isOpen: boolean
    loadProfileState: TaskState
    loadProfileError: string | null
    loadedProfileUserId: string | null
    loadedProfile: PublicUserProfile | null
    targetElement: HTMLSpanElement | HTMLButtonElement | null
}

type ProfileIdentityDeps = {
    bgModules: ExtUIContextType['bgModules']
    initialInputs: UserProfileIdentityLogicDependencies
}

export class UserProfileIdentityLogic extends Logic<
    ProfileIdentityDeps,
    UserProfileIdentityLogicState
> {
    protected onInputsChange(
        previous: UserProfileIdentityLogicDependencies,
    ): void {
        if (previous.userId !== this.currentInputs.userId) {
            this.clearPendingOpen()
            this.clearPendingClose()
            this.requestGeneration += 1
            this.setState({
                isOpen: false,
                loadProfileState: 'pristine',
                loadProfileError: null,
                loadedProfileUserId: null,
                loadedProfile: null,
            })
        }
    }

    private openTimeoutId: number | null = null
    private closeTimeoutId: number | null = null
    private requestGeneration = 0

    constructor(deps: ProfileIdentityDeps) {
        super({
            deps,
            initialState: {
                isOpen: false,
                loadProfileState: 'pristine',
                loadProfileError: null,
                loadedProfileUserId: null,
                loadedProfile: null,
                targetElement: null,
            },
        })
    }

    setTargetElement = (
        targetElement: HTMLSpanElement | HTMLButtonElement | null,
    ): void => {
        this.setState({ targetElement })
    }

    protected async onCleanup(): Promise<void> {
        this.clearPendingOpen()
        this.clearPendingClose()
        this.requestGeneration += 1
    }

    scheduleOpen = () => {
        if (!this.canOpen()) {
            return
        }

        this.clearPendingOpen()
        this.clearPendingClose()
        this.openTimeoutId = window.setTimeout(() => {
            this.openTimeoutId = null
            void this.open()
        }, OPEN_DELAY_MS)
    }

    open = async () => {
        if (!this.canOpen()) {
            return
        }

        this.clearPendingClose()
        this.setState({ isOpen: true })
        await this.loadProfileIfNeeded()
    }

    scheduleClose = () => {
        this.clearPendingOpen()
        this.clearPendingClose()
        this.closeTimeoutId = window.setTimeout(() => {
            this.closeTimeoutId = null
            this.setState({ isOpen: false })
        }, CLOSE_DELAY_MS)
    }

    close = () => {
        this.clearPendingOpen()
        this.clearPendingClose()
        this.setState({ isOpen: false })
    }

    keepOpen = () => {
        this.clearPendingClose()
    }

    handleFocus = () => {
        void this.open()
    }

    handleBlur = () => {
        this.close()
    }

    private canOpen(): boolean {
        return (
            this.currentInputs.enablePopup &&
            this.currentInputs.userId.trim().length > 0
        )
    }

    private async loadProfileIfNeeded(): Promise<void> {
        const normalizedUserId = this.currentInputs.userId.trim()
        if (
            !normalizedUserId ||
            this.currentInputs.cachedProfile ||
            !this.currentInputs.requestProfile
        ) {
            return
        }

        if (
            this.state.loadedProfileUserId === normalizedUserId &&
            this.state.loadedProfile
        ) {
            return
        }

        const signal = this.signal
        const generation = this.requestGeneration + 1
        this.requestGeneration = generation
        this.setState({ loadProfileState: 'running', loadProfileError: null })

        try {
            const profile =
                await this.currentInputs.requestProfile(normalizedUserId)
            if (signal.aborted || this.requestGeneration !== generation) {
                return
            }

            this.setState({
                loadedProfileUserId: normalizedUserId,
                loadedProfile: profile,
            })
        } catch (error) {
            if (signal.aborted || this.requestGeneration !== generation) {
                return
            }

            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'user-profile-identity:load-profile',
                    errorClass: 'yellow',
                },
            })
            this.setState({
                loadedProfileUserId: normalizedUserId,
                loadedProfile: null,
                loadProfileState: 'error',
                loadProfileError:
                    error instanceof Error ? error.message : String(error),
            })
        } finally {
            if (
                !signal.aborted &&
                this.requestGeneration === generation &&
                this.state.loadProfileState === 'running'
            ) {
                this.setState({ loadProfileState: 'success' })
            }
        }
    }

    private clearPendingOpen(): void {
        if (this.openTimeoutId == null) {
            return
        }

        window.clearTimeout(this.openTimeoutId)
        this.openTimeoutId = null
    }

    private clearPendingClose(): void {
        if (this.closeTimeoutId == null) {
            return
        }

        window.clearTimeout(this.closeTimeoutId)
        this.closeTimeoutId = null
    }
}
