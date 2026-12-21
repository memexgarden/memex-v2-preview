import {
    parseMobileAppLinkSearchParams,
    redirectMobileAppSystemPath,
} from '../utils/mobile-app-link-routing'
import type { WelcomeScreenSearchParams } from '../types'

/** Android can leave `getInitialURL` pending; expo-router gave up after 150 ms. */
const ANDROID_INITIAL_URL_TIMEOUT_MS = 150

export interface NativeAppLinkServiceDependencies {
    platform: string
    linking: {
        /**
         * expo-linking's native module: iOS and Android store the launch link
         * before JS starts, so it is readable synchronously. Absent when the
         * native module is missing; the async `getInitialURL` path covers that.
         */
        getLinkingURL?(): string | null
        getInitialURL(): Promise<string | null>
        addEventListener(
            type: 'url',
            listener: (event: { url: string }) => void,
        ): { remove(): void }
        createURL(path: string): string
    }
    shareIntentModule:
        | { hasShareIntent(shareExtensionKey: string): boolean }
        | null
        | undefined
    shareExtensionKey: string
}

export interface NativeAppLinkServiceInterface {
    /** Synchronous launch search params when the OS exposes them immediately (iOS, Android). */
    getInitialSearchParamsSync?(): WelcomeScreenSearchParams | null
    /** Search params of the link that launched the app. */
    getInitialSearchParams(): Promise<WelcomeScreenSearchParams>
    /** Search params of each link the OS opens while the app runs. */
    subscribeToSearchParams(
        listener: (searchParams: WelcomeScreenSearchParams) => void,
    ): () => void
}

/** The app's links: what `+native-intent` and expo-router's linking did. */
export class NativeAppLinkService implements NativeAppLinkServiceInterface {
    constructor(private readonly deps: NativeAppLinkServiceDependencies) {}

    getInitialSearchParamsSync(): WelcomeScreenSearchParams | null {
        if (typeof this.deps.linking.getLinkingURL !== 'function') {
            return null
        }
        // Android share intents carry no link: the root URL plus the pending
        // share intent resolves to the share path in `resolveSearchParams`.
        const url =
            this.deps.linking.getLinkingURL() ??
            this.deps.linking.createURL('/')
        return this.resolveSearchParams(url, true)
    }

    async getInitialSearchParams(): Promise<WelcomeScreenSearchParams> {
        const syncParams = this.getInitialSearchParamsSync()
        if (syncParams !== null) {
            return syncParams
        }
        const url =
            (await this.getLaunchUrl()) ?? this.deps.linking.createURL('/')
        return this.resolveSearchParams(url, true)
    }

    subscribeToSearchParams(
        listener: (searchParams: WelcomeScreenSearchParams) => void,
    ): () => void {
        const subscription = this.deps.linking.addEventListener(
            'url',
            ({ url }) => {
                listener(this.resolveSearchParams(url, false))
            },
        )
        return () => subscription.remove()
    }

    /** Only reached when `getLinkingURL` is unavailable. */
    private getLaunchUrl(): Promise<string | null> {
        let timer: ReturnType<typeof setTimeout> | undefined
        return Promise.race([
            this.deps.linking.getInitialURL(),
            new Promise<null>((resolve) => {
                timer = setTimeout(
                    () => resolve(null),
                    ANDROID_INITIAL_URL_TIMEOUT_MS,
                )
            }),
        ]).finally(() => {
            if (timer !== undefined) {
                clearTimeout(timer)
            }
        })
    }

    private resolveSearchParams(
        url: string,
        initial: boolean,
    ): WelcomeScreenSearchParams {
        const path = redirectMobileAppSystemPath(
            { path: url, initial },
            {
                platform: this.deps.platform,
                hasPendingShareIntent: () =>
                    this.deps.shareIntentModule?.hasShareIntent(
                        this.deps.shareExtensionKey,
                    ) === true,
            },
        )
        return parseMobileAppLinkSearchParams(path)
    }
}
