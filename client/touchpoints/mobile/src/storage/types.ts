import type { NativeAuthSessionStorageInterface } from "~/features/auth/storage/types";
import type {
  MobileContentScriptAsyncStorage,
  MobileContentScriptSourceFileStorage,
} from "~/features/mobile-content-script-cache/storage/types";
import type { ShellThemeStorageInterface } from "~/features/global-ui-state/storage/types";

export interface MobileStorageModules {
  asyncStorage: MobileContentScriptAsyncStorage;
  fileSystem: MobileContentScriptSourceFileStorage;
  nativeAuthSession: NativeAuthSessionStorageInterface;
  shellTheme: ShellThemeStorageInterface;
}
