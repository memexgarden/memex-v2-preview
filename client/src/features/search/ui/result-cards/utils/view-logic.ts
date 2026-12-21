import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'

export interface AnnotationAuthorProfileLookup {
    loadPublicUserProfileById(userId: string): Promise<PublicUserProfile | null>
}

export interface AnnotationAuthorIdentityLogicDependencies {
    userId: string
    cachedProfile?: PublicUserProfile
    profileLookup?: AnnotationAuthorProfileLookup
}

export interface AnnotationAuthorIdentityLogicState {
    loadProfileState: TaskState
    loadProfileError: string | null
    loadedProfileState: {
        userId: string
        profile: PublicUserProfile
    } | null
}

export class AnnotationAuthorIdentityLogic extends Logic<
    AnnotationAuthorIdentityLogicDependencies,
    AnnotationAuthorIdentityLogicState
> {
    constructor(deps: AnnotationAuthorIdentityLogicDependencies) {
        super({
            deps,
            initialState: {
                loadedProfileState: null,
                loadProfileState: 'pristine',
                loadProfileError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        await this.refreshProfile()
    }

    private async refreshProfile(): Promise<void> {
        const signal = this.signal
        const { cachedProfile, profileLookup, userId } = this.deps
        if (!userId || cachedProfile || !profileLookup) {
            this.setState({
                loadProfileState: 'pristine',
                loadProfileError: null,
            })
            return
        }

        this.setState({ loadProfileState: 'running', loadProfileError: null })
        try {
            const profile =
                await profileLookup.loadPublicUserProfileById(userId)
            if (signal.aborted) {
                return
            }
            this.setState({
                ...(profile ? { loadedProfileState: { userId, profile } } : {}),
                loadProfileState: 'success',
            })
        } catch (error) {
            if (signal.aborted) {
                return
            }
            this.setState({
                loadProfileState: 'error',
                loadProfileError:
                    error instanceof Error ? error.message : String(error),
            })
        }
    }

    getLoadedProfile(
        state: Readonly<AnnotationAuthorIdentityLogicState>,
    ): PublicUserProfile | undefined {
        const { loadedProfileState } = state
        return loadedProfileState?.userId === this.deps.userId
            ? loadedProfileState.profile
            : undefined
    }

    requestProfile = (userId: string): Promise<PublicUserProfile | null> => {
        if (!this.deps.profileLookup) {
            return Promise.reject(
                new Error('Public profile lookup is not configured'),
            )
        }
        return this.deps.profileLookup.loadPublicUserProfileById(userId)
    }
}
