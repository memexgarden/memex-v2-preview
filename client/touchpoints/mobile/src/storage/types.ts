import type { NativeAuthSessionStorageInterface } from "~/features/auth/storage/types";
import type {
  MobileContentScriptAsyncStorage,
  MobileContentScriptSourceFileStorage,
} from "~/features/mobile-content-script-cache/storage/types";
import type { ShellThemeStorage } from "~/features/global-ui-state/storage";

export interface MobileStorageModules {
  asyncStorage: MobileContentScriptAsyncStorage;
  fileSystem: MobileContentScriptSourceFileStorage;
  nativeAuthSession: NativeAuthSessionStorageInterface;
  shellTheme: ShellThemeStorage;
}
