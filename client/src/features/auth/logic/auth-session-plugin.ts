import type { AuthUser } from "@app/common/features/auth/services/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

type NoDeps = Record<string, never>;

/** The auth user of this client since its start; undefined before the first read. */
export class AuthSessionPlugin extends LogicPlugin<
  NoDeps,
  Record<string, never>
> {
  private currentAuthUser: AuthUser | null | undefined = undefined;
  private isInitialReadCompleted = false;
  private linkRun: Promise<void> | null = null;

  constructor() {
    super({ deps: {}, initialState: {} });
  }

  get authUser(): AuthUser | null | undefined {
    return this.currentAuthUser;
  }

  setAuthUser(authUser: AuthUser | null): void {
    this.currentAuthUser = authUser;
  }

  get hasCompletedInitialRead(): boolean {
    return this.isInitialReadCompleted;
  }

  completeInitialRead(): void {
    this.isInitialReadCompleted = true;
  }

  /** The first run of the browser's sign-in link; null before the start. */
  get initialLinkRun(): Promise<void> | null {
    return this.linkRun;
  }

  setInitialLinkRun(linkRun: Promise<void>): void {
    this.linkRun = linkRun;
  }
}
