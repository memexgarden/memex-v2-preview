import { getMemexInstanceDisplayName } from '@app/common/features/self-hosting/endpoints'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { MobileInstanceBootFailure } from '~/setup/types'

export interface MobileInstanceRecoveryState {
    retryState: TaskState
    retryError: string | null
    returnToDefaultInstanceState: TaskState
    returnToDefaultInstanceError: string | null
}

export interface MobileInstanceRecoveryDeps {
    failure: MobileInstanceBootFailure
}

/** Names the instance on the way-back action: "Memex Cloud" or its bare host. */
export const formatMobileInstanceHost = getMemexInstanceDisplayName

export const resolveMobileInstanceRecoveryColorTheme = (
    failure: MobileInstanceBootFailure,
    systemColorScheme: string | null | undefined,
): 'light' | 'dark' => {
    const preference = failure.preloadedTheme?.colorThemePreference
    if (preference === 'light' || preference === 'dark') return preference
    return systemColorScheme === 'dark' ? 'dark' : 'light'
}

/** Startup setup failed: retry the chosen instance or return to the default deployment. Both reload the app on success. */
export class InstanceRecoveryLogic extends Logic<
    MobileInstanceRecoveryDeps,
    MobileInstanceRecoveryState
> {
    constructor(deps: MobileInstanceRecoveryDeps) {
        super({
            deps,
            initialState: {
                retryState: 'pristine',
                retryError: null,
                returnToDefaultInstanceState: 'pristine',
                returnToDefaultInstanceError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        // Nothing else hides the splash screen while the app shell is not mounted.
        void this.deps.failure.services.mobileSystemUI
            .hideSplash()
            .catch((error: unknown) => {
                this.deps.failure.services.errorHandling.captureError(error, {
                    context:
                        'Failed to hide the splash screen for instance recovery',
                    errorClass: 'yellow',
                })
            })
    }

    retry = () => {
        return this.executeTask('retry', () => {
            this.setState({ returnToDefaultInstanceError: null })
            return this.selectInstance(
                this.deps.failure.instance.selectedOrigin,
                'Retry the mobile instance after a failed startup',
            )
        })
    }

    returnToDefaultInstance = () => {
        return this.executeTask('returnToDefaultInstance', () => {
            this.setState({ retryError: null })
            return this.selectInstance(
                null,
                'Return to the default deployment after a failed startup',
            )
        })
    }

    private async selectInstance(
        origin: string | null,
        context: string,
    ): Promise<void> {
        try {
            await this.deps.failure.mobileInstance.selectInstance(origin)
        } catch (error) {
            this.deps.failure.services.errorHandling.captureError(error, {
                context,
                errorClass: 'red',
            })
            throw error
        }
    }
}
