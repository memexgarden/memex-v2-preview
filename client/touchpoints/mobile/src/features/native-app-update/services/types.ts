export type NativeAppUpdatePlatform = 'ios' | 'android'

export type NativeAppUpdateCheckResult =
    | {
          status: 'available'
          platform: NativeAppUpdatePlatform
          currentVersion: string
          latestVersion: string
          storeUrl: string
      }
    | {
          status: 'not_available'
      }

export type NativeAppUpdateLookupResult =
    | NativeAppUpdateCheckResult
    | {
          status: 'ios_store_version'
          currentVersion: string
          latestVersion: string
          storeUrl: string
      }

export interface NativeAppUpdateServiceInterface {
    checkForUpdate(): Promise<NativeAppUpdateLookupResult>
}
