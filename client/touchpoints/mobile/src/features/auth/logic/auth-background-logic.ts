import { Logic } from "@app/common/features/core/logic/logic";
import type { NativeAuthSessionStorageInterface } from "../storage";
import type { AuthBackgroundRemoteInterface } from "./types";

type AuthBackgroundDeps = { storage: NativeAuthSessionStorageInterface };

export class AuthBackgroundLogic extends Logic<
  AuthBackgroundDeps,
  Record<string, never>
> {
  readonly remoteInterface: AuthBackgroundRemoteInterface;

  constructor(deps: AuthBackgroundDeps) {
    super({ deps, initialState: {} });
    const { storage } = deps;
    this.remoteInterface = {
      getAuthSession: () => storage.getAuthSession(),
      setAuthSession: (session) => storage.setAuthSession(session),
    };
  }
}

export type { AuthBackgroundRemoteInterface } from "./types";
