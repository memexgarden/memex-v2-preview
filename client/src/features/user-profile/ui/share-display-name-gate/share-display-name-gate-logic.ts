import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import type { UserProfileBackgroundRemoteInterface } from '@/features/user-profile/background/types'
import {
    SettingsLogic,
    type SettingsLogicDeps,
    type SettingsLogicProps,
} from '@/features/settings/ui/logic'
import type { UserDoc } from '@app/common/features/users/types'
import type { ShareDisplayNameGateOverlayProps } from './types'

export type ShareDisplayNameGateLogicProps = SettingsLogicProps &
    Omit<
        ShareDisplayNameGateOverlayProps,
        keyof SettingsLogicDeps | 'globalState'
    > & {
        /** The signed-in user. A change to the user ID restarts an open profile edit. */
        user: UserDoc | null
    }

export class ShareDisplayNameGateLogic extends SettingsLogic<
    ShareDisplayNameGateLogicProps,
    { confirmation: ConfirmationDialogLogic }
> {
    private isProfileReady = false

    constructor(
        deps: SettingsLogicDeps & {
            initialInputs: ShareDisplayNameGateLogicProps
        },
    ) {
        super({
            ...deps,
            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const settingsInitialization = super.onInitialize()
        this.isProfileReady = true
        const profileEditInitialization = this.currentInputs.isOpen
            ? this.beginUserProfileEdit(this.currentInputs.user)
            : Promise.resolve()

        await Promise.all([settingsInitialization, profileEditInitialization])
    }

    protected onInputsChange(
        previous: Readonly<ShareDisplayNameGateLogicProps>,
    ): void {
        super.onInputsChange(previous)
        if (
            this.isProfileReady &&
            this.currentInputs.isOpen &&
            (!previous.isOpen ||
                previous.user?.id !== this.currentInputs.user?.id)
        )
            void this.beginUserProfileEdit(this.currentInputs.user)
    }

    /** Uploads the chosen file and clears the input so the same file can be chosen again. */
    handleAvatarFileChange = (event: { currentTarget: HTMLInputElement }) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) {
            void this.uploadUserAvatarFile(file)
        }
    }

    /** Uploads the chosen file and clears the input so the same file can be chosen again. */
    handleBannerFileChange = (event: { currentTarget: HTMLInputElement }) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) {
            void this.uploadUserBannerFile(file)
        }
    }

    confirmClose = (): boolean => {
        if (!this.hasUnsavedProfileEdits()) {
            return true
        }

        void this.runSettingsTask('profileAction', async () => {
            const signal = this.signal
            const confirmed = await this.plugins.confirmation.request(
                'Discard your profile changes?',
            )
            if (confirmed && !signal.aborted) this.close()
        })
        return false
    }

    cancel = (): void => {
        if (!this.confirmClose()) {
            return
        }

        this.currentInputs.onCancel()
    }

    close = (): void => {
        this.currentInputs.onCancel()
    }

    saveAndContinue = async (): Promise<void> => {
        const didSave = await this.saveUserProfile({
            requireDisplayName: true,
            requireDisplayNameError:
                this.currentInputs.displayNameRequiredError,
        })
        if (!didSave) {
            return
        }

        await this.runSettingsTask('profileAction', async () => {
            await this.currentInputs.onSaved()
        })
    }

    checkMemexHandleAvailability = (
        input: Parameters<
            UserProfileBackgroundRemoteInterface['checkMemexHandleAvailability']
        >[0],
    ): Promise<boolean> =>
        this.deps.bgModules.userProfile.checkMemexHandleAvailability(input)

    requestLifetimeHandleUpgrade = async (): Promise<void> => {
        await this.runSettingsTask('profileAction', () =>
            this.deps.globalLogic.requestUpgradeFlow({
                source: 'share-display-name-profile-handle',
            }),
        )
    }
}
