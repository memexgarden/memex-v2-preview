import type {
    NativeAuthBrowserResult,
    NativeAuthBrowserServiceInterface,
} from './types'

export interface NativeAuthBrowserModule {
    maybeCompleteAuthSession(): unknown
    openAuthSessionAsync(
        authorizeUrl: string,
        callbackUrl: string,
        options?: {
            createTask?: boolean
            useProxyActivity?: boolean
        },
    ): Promise<{ type: string; url?: string }>
}

export interface NativeAuthBrowserServiceDependencies {
    platform: 'ios' | 'android'
    loadWebBrowser(): Promise<NativeAuthBrowserModule>
}

export class NativeAuthBrowserService implements NativeAuthBrowserServiceInterface {
    private webBrowserPromise: Promise<NativeAuthBrowserModule> | null = null

    constructor(private readonly deps: NativeAuthBrowserServiceDependencies) {}

    async openAuthSession(
        authorizeUrl: string,
        callbackUrl: string,
    ): Promise<NativeAuthBrowserResult> {
        const webBrowser = await this.loadWebBrowser()
        const result = await webBrowser.openAuthSessionAsync(
            authorizeUrl,
            callbackUrl,
            this.deps.platform === 'android'
                ? {
                      createTask: true,
                      useProxyActivity: true,
                  }
                : undefined,
        )
        return {
            status:
                result.type === 'success'
                    ? 'success'
                    : result.type === 'cancel'
                      ? 'cancelled'
                      : 'failed',
            url: typeof result.url === 'string' ? result.url : undefined,
        }
    }

    private loadWebBrowser(): Promise<NativeAuthBrowserModule> {
        if (!this.webBrowserPromise) {
            this.webBrowserPromise = this.deps
                .loadWebBrowser()
                .then((module) => {
                    module.maybeCompleteAuthSession()
                    return module
                })
        }
        return this.webBrowserPromise
    }
}

let expoWebBrowserPromise: Promise<typeof import('expo-web-browser')> | null =
    null

export async function loadExpoWebBrowser(): Promise<
    typeof import('expo-web-browser')
> {
    if (!expoWebBrowserPromise) {
        expoWebBrowserPromise = import('expo-web-browser').then((module) => {
            module.maybeCompleteAuthSession()
            return module
        })
    }
    return expoWebBrowserPromise
}
