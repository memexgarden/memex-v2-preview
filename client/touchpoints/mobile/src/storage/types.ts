import type { NativeAuthSessionStorage } from '~/features/auth/storage'
import type {
    MobileContentScriptAsyncStorage,
    MobileContentScriptSourceFileStorage,
} from '~/features/mobile-content-script-cache/storage/types'
import type { ShellThemeStorage } from '~/features/global-ui-state/storage'

export interface MobileStorageModules {
    asyncStorage: MobileContentScriptAsyncStorage
    fileSystem: MobileContentScriptSourceFileStorage
    nativeAuthSession: NativeAuthSessionStorage
    shellTheme: ShellThemeStorage
}
