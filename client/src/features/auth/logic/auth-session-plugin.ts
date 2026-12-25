import type { AuthUser } from "@app/common/features/auth/services/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

type NoDeps = Record<string, never>;

const SESSION_CHECK_INTERVAL_MS = 60_000;

/** The auth user of this client since its start; undefined before the first read. */
export class AuthSessionPlugin extends LogicPlugin<
  NoDeps,
  Record<string, never>
> {
  private account = new AbortController();
  private readonly profileReads = new Map<string | null, AbortController>();
  private signOut = new AbortController();
  private currentAuthUser: AuthUser | null | undefined = undefined;
  private isInitialReadCompleted = false;
  private isInitialReadFailed = false;
  private linkRun: Promise<void> | null = null;
  private lastSessionCheck: { userId: string; at: number } | null = null;

  constructor() {
    super({ deps: {}, initialState: {} });
  }

  get authUser(): AuthUser | null | undefined {
    return this.currentAuthUser;
  }

  get accountSignal(): AbortSignal {
    return this.account.signal;
  }

  /** Aborts at the next request to sign out; cleanup does not abort it. */
  get signOutSignal(): AbortSignal {
    return this.signOut.signal;
  }

  /** Ends the sign-ins that run now. A later sign-in gets a new signal. */
  startSignOut(): void {
    this.signOut.abort();
    this.signOut = new AbortController();
  }

  /**
   * For profile reads of one account. It aborts when the session gets another
   * account, not when the session confirms this one.
   */
  profileSignal(userId: string | null): AbortSignal {
    let read = this.profileReads.get(userId);
    if (!read) {
      read = new AbortController();
      this.profileReads.set(userId, read);
    }
    return read.signal;
  }

  /**
   * Whether the session went from the account of this profile signal to another
   * one. Cleanup also aborts the signal, but it does not end the account.
   */
  hasLeftAccount(userId: string, signal: AbortSignal): boolean {
    const { currentAuthUser } = this;
    return (
      signal.aborted &&
      currentAuthUser !== undefined &&
      currentAuthUser?.uid !== userId
    );
  }

  private invalidateReads(nextUserId?: string | null): void {
    this.account.abort();
    this.account = new AbortController();
    for (const [userId, read] of this.profileReads) {
      if (userId === nextUserId) continue;
      this.profileReads.delete(userId);
      read.abort();
    }
  }

  setAuthUser(authUser: AuthUser | null): void {
    const previous = this.currentAuthUser;
    // First, because an aborted read continues at once and reads the user.
    this.currentAuthUser = authUser;
    this.isInitialReadFailed = false;
    if (previous === undefined || previous?.uid !== authUser?.uid) {
      this.invalidateReads(authUser?.uid ?? null);
    }
  }

  /** Whether the session told that nobody is signed in; a failed read does not. */
  get isSignedOut(): boolean {
    return this.currentAuthUser === null && !this.isInitialReadFailed;
  }

  /** A failed read is no account change, so profile reads continue. */
  failInitialRead(): void {
    this.currentAuthUser = null;
    this.isInitialReadFailed = true;
  }

  get hasCompletedInitialRead(): boolean {
    return this.isInitialReadCompleted;
  }

  completeInitialRead(): void {
    this.isInitialReadCompleted = true;
  }

  /** False when the session of this user was checked in the last minute. */
  startSessionCheck(userId: string): boolean {
    const { lastSessionCheck } = this;
    const now = Date.now();
    if (
      lastSessionCheck?.userId === userId &&
      now - lastSessionCheck.at < SESSION_CHECK_INTERVAL_MS
    ) {
      return false;
    }
    this.lastSessionCheck = { userId, at: now };
    return true;
  }

  /** The first run of the browser's sign-in link; null before the start. */
  get initialLinkRun(): Promise<void> | null {
    return this.linkRun;
  }

  setInitialLinkRun(linkRun: Promise<void>): void {
    this.linkRun = linkRun;
  }

  reset(): void {
    this.invalidateReads();
    this.currentAuthUser = undefined;
    this.isInitialReadCompleted = false;
    this.isInitialReadFailed = false;
    this.linkRun = null;
    this.lastSessionCheck = null;
  }
}
