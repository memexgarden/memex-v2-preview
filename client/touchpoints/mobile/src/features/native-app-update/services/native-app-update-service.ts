import type {
    NativeAppUpdateCheckResult,
    NativeAppUpdateLookupResult,
    NativeAppUpdatePlatform,
    NativeAppUpdateServiceInterface,
} from './types'

interface NativeAppUpdateServiceDeps {
    platform: NativeAppUpdatePlatform
    currentVersion: string
    fetch: typeof fetch
    isEnabled: boolean
    androidNativeUpdateModule?: AndroidNativeAppUpdateModule
    iosBundleIdentifier?: string
    iosLookupUrl?: string
    iosStoreUrl: string
    androidPackageName?: string
    androidStoreUrl: string
}

interface AppleLookupResult {
    resultCount?: unknown
    results?: unknown
}

interface AppleLookupAppResult {
    bundleId?: unknown
    trackViewUrl?: unknown
    version?: unknown
}

interface AndroidNativeAppUpdateModule {
    checkForUpdate(): Promise<AndroidNativeAppUpdateResult>
}

interface AndroidNativeAppUpdateResult {
    isAvailable?: unknown
    availableVersionCode?: unknown
}

const DEFAULT_IOS_LOOKUP_URL = 'https://itunes.apple.com/lookup'

function getString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export class NativeAppUpdateService implements NativeAppUpdateServiceInterface {
    constructor(private deps: NativeAppUpdateServiceDeps) {}

    async checkForUpdate(): Promise<NativeAppUpdateLookupResult> {
        const currentVersion = this.deps.currentVersion.trim()

        if (!this.deps.isEnabled || !currentVersion) {
            return { status: 'not_available' }
        }

        if (this.deps.platform === 'ios') {
            return this.checkIosStoreVersion(currentVersion)
        }

        return this.checkAndroidNativeUpdate(currentVersion)
    }

    private async checkIosStoreVersion(
        currentVersion: string,
    ): Promise<NativeAppUpdateLookupResult> {
        const bundleIdentifier = this.deps.iosBundleIdentifier?.trim()

        if (!bundleIdentifier) {
            return { status: 'not_available' }
        }

        const lookupUrl = new URL(
            this.deps.iosLookupUrl ?? DEFAULT_IOS_LOOKUP_URL,
        )
        lookupUrl.searchParams.set('bundleId', bundleIdentifier)
        lookupUrl.searchParams.set('country', 'us')

        const response = await this.deps.fetch(lookupUrl.toString(), {
            cache: 'no-store',
        })
        if (!response.ok) {
            throw new Error(
                `Apple app lookup failed with status ${response.status}`,
            )
        }

        const payload = (await response.json()) as AppleLookupResult
        const result = Array.isArray(payload.results)
            ? payload.results.find((candidate) => {
                  const app = candidate as AppleLookupAppResult
                  return getString(app.bundleId) === bundleIdentifier
              })
            : undefined
        const appResult = result as AppleLookupAppResult | undefined
        const latestVersion = getString(appResult?.version)

        if (!latestVersion) {
            return { status: 'not_available' }
        }

        return {
            status: 'ios_store_version',
            currentVersion,
            latestVersion,
            storeUrl:
                getString(appResult?.trackViewUrl) ?? this.deps.iosStoreUrl,
        }
    }

    private async checkAndroidNativeUpdate(
        currentVersion: string,
    ): Promise<NativeAppUpdateCheckResult> {
        const androidPackageName = this.deps.androidPackageName?.trim()
        const androidNativeUpdateModule = this.deps.androidNativeUpdateModule

        if (!androidPackageName) {
            return { status: 'not_available' }
        }

        if (!androidNativeUpdateModule) {
            throw new Error('Native Android app update module unavailable')
        }

        const result = await androidNativeUpdateModule.checkForUpdate()
        if (result.isAvailable !== true) {
            return { status: 'not_available' }
        }

        const latestVersion =
            typeof result.availableVersionCode === 'number'
                ? result.availableVersionCode.toString()
                : 'available'

        return {
            status: 'available',
            platform: 'android',
            currentVersion,
            latestVersion,
            storeUrl: this.deps.androidStoreUrl,
        }
    }
}
