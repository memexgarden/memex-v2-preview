import type { MobileSystemUIServiceInterface } from './types'

export interface MobileSystemUIServiceDependencies {
    splashScreen: {
        preventAutoHideAsync(): Promise<boolean>
        hideAsync(): Promise<void>
    }
    systemUI: {
        setBackgroundColorAsync(color: string): Promise<void>
    }
}

export class MobileSystemUIService implements MobileSystemUIServiceInterface {
    constructor(private readonly deps: MobileSystemUIServiceDependencies) {}

    async preventSplashAutoHide(): Promise<void> {
        await this.deps.splashScreen.preventAutoHideAsync()
    }

    async hideSplash(): Promise<void> {
        await this.deps.splashScreen.hideAsync()
    }

    async setBackgroundColor(color: string): Promise<void> {
        await this.deps.systemUI.setBackgroundColorAsync(color)
    }
}
