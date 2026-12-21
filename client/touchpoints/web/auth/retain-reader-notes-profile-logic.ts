import type { UserDoc } from '@app/common/features/users/types'
import {
    SettingsLogic,
    type SettingsLogicDependencies,
    type SettingsLogicDeps,
} from '@/features/settings/ui/logic'

export interface RetainReaderNotesProfileLogicDependencies extends SettingsLogicDependencies {
    user: UserDoc | null
    browserWindow: Window
    returnPath: string
}

type RetainReaderNotesProfileDeps = SettingsLogicDeps & {
    browserWindow: Window
}
type RetainReaderNotesProfileProps = Omit<
    RetainReaderNotesProfileLogicDependencies,
    keyof RetainReaderNotesProfileDeps | 'globalState'
>

export class RetainReaderNotesProfileLogic extends SettingsLogic<
    RetainReaderNotesProfileProps,
    Record<string, never>,
    RetainReaderNotesProfileDeps
> {
    private isProfileReady = false

    readonly avatarFileInputRef: { current: HTMLInputElement | null } = {
        current: null,
    }
    readonly bannerFileInputRef: { current: HTMLInputElement | null } = {
        current: null,
    }

    protected async onInitialize(): Promise<void> {
        const settingsInitialization = super.onInitialize()
        this.isProfileReady = true
        await this.beginUserProfileEdit(this.currentInputs.user)
        await settingsInitialization
    }

    protected onInputsChange(
        previous: Readonly<RetainReaderNotesProfileProps>,
    ): void {
        super.onInputsChange(previous)
        if (this.isProfileReady && previous.user !== this.currentInputs.user) {
            void this.beginUserProfileEdit(this.currentInputs.user)
        }
    }

    openAvatarFilePicker = (): void => {
        this.avatarFileInputRef.current?.click()
    }

    openBannerFilePicker = (): void => {
        this.bannerFileInputRef.current?.click()
    }

    handleAvatarFileChange = async (event: {
        currentTarget: HTMLInputElement
    }): Promise<void> => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) {
            await this.uploadUserAvatarFile(file)
        }
    }

    handleBannerFileChange = async (event: {
        currentTarget: HTMLInputElement
    }): Promise<void> => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) {
            await this.uploadUserBannerFile(file)
        }
    }

    saveAndReturnToReader = async (): Promise<void> => {
        const signal = this.signal
        const didSave = await this.saveUserProfile({
            requireDisplayName: true,
        })
        if (didSave && !signal.aborted) {
            this.deps.browserWindow.location.replace(
                this.currentInputs.returnPath,
            )
        }
    }

    requestLifetimeHandleUpgrade = (): void => {
        void this.runSettingsTask('profileAction', () =>
            this.deps.globalLogic.requestUpgradeFlow({
                source: 'retain-reader-notes-profile-handle',
            }),
        )
    }
}
