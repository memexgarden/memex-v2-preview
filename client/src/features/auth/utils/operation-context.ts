import type { AuthUser } from "@app/common/features/auth/services/types";
import type { CurrentUserPlugin } from "../logic/current-user-plugin";
import type { AuthBackgroundEvent, Deps } from "../logic/types";
import type { UserInitializationPlugin } from "../logic/user-initialization-plugin";

/**
 * What the auth Background Logic can give an operation. Each operation picks
 * the members that it uses in its own parameter type.
 */
export interface AuthOperationContext {
  auth: Deps["services"]["auth"];
  cloudFunctions: Deps["services"]["cloudFunctions"];
  logger: Deps["services"]["logger"];
  userStorage: Deps["storage"]["user"];
  extensionBrowser: Deps["extensionBrowser"];
  isWebApp: boolean;
  currentUser: CurrentUserPlugin;
  userInitialization: UserInitializationPlugin;
  events: { emitDetached(event: AuthBackgroundEvent): void };
  /** The tab of the current RPC call, read when the call starts. */
  callingTabId: number | undefined;
  /** The auth user since the start of the Logic. */
  getCurrentAuthUser(): Promise<AuthUser | null>;
  setCurrentAuthUser(authUser: AuthUser): void;
}
