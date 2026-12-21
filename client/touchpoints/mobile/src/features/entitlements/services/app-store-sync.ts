import { NativeModules, Platform } from 'react-native'
import {
    syncAppStoreIfAvailableWithParams,
    type AppStoreSyncModuleShape,
} from './app-store-sync-utils'

const appStoreSyncModule = NativeModules.AppStoreSyncModule as
    | AppStoreSyncModuleShape
    | undefined

export async function syncAppStoreIfAvailable(): Promise<void> {
    await syncAppStoreIfAvailableWithParams({
        platform: Platform.OS,
        module: appStoreSyncModule,
    })
}
