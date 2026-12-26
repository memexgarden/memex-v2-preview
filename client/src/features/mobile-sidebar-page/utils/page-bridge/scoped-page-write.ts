import { Effect } from "effect";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import type {
  PageHelperScopeAccess,
  ResolvedMobileSidebarPageScope,
} from "../../types";
import { reject } from "./scoped-module-sanitizers";

/** The account of the page when its request came in. */
export interface PageAccount {
  /** Each write names it, because the session changes before the app does. */
  expectedUserId?: string;
  /** False after another account signed in. */
  isCurrent(): boolean;
  /** Throws after another account signed in. */
  require(): void;
}

export interface PageAccountDeps {
  globalLogic: {
    state: Pick<OptionsContextType["globalLogic"]["state"], "user">;
  };
  /** The account that the page has; undefined is unknown, null is signed out. */
  getPageUserId(): string | null | undefined;
}

/**
 * A request does not say which account it is for, so read this at once when
 * the request comes in, before the first wait.
 */
export function readPageAccount({
  globalLogic,
  getPageUserId,
}: PageAccountDeps): PageAccount {
  const pageUserId = getPageUserId();
  const isCurrent = () => (globalLogic.state.user?.id ?? null) === pageUserId;
  return {
    expectedUserId: pageUserId ?? undefined,
    isCurrent,
    require: () => {
      if (!isCurrent()) reject("the account changed");
    },
  };
}

interface PageCall<Sent, Answer> {
  /** Reads and checks the request. The returned Effect sends it. */
  check(
    scope: ResolvedMobileSidebarPageScope,
    ...params: unknown[]
  ): (
    account: Pick<PageAccount, "expectedUserId">,
  ) => Effect.Effect<Sent, unknown>;
  /** Makes the answer for the page. */
  finish(scope: ResolvedMobileSidebarPageScope, sent: Sent): Answer;
}

/**
 * Makes the calls that the page can ask for. A write goes only to the account
 * that the page had then, and finishes for it. An account read also has no
 * answer after another account signed in. A read stops when the page cancels
 * its call. A write, also one of the device, always finishes.
 */
export function createPageCalls(
  deps: PageAccountDeps & {
    scopeAccess: Pick<PageHelperScopeAccess, "requireScope">;
  },
) {
  const createCall =
    (kind: "any-account" | "device-write" | "write" | "account-read") =>
    <Sent, Answer>({ check, finish }: PageCall<Sent, Answer>) =>
      // A regular function, because the transport gives the call its signal
      // through the receiver.
      function (
        this: { rpcContext?: RpcContext } | void,
        ...params: unknown[]
      ): Promise<Answer> {
        const account = readPageAccount(deps);
        const isWrite = kind === "write" || kind === "device-write";
        const signal = isWrite ? undefined : this?.rpcContext?.signal;
        return runCacheRead(
          Effect.gen(function* () {
            const scope = yield* cacheRead(() =>
              deps.scopeAccess.requireScope(),
            );
            const send = yield* Effect.try({
              try: () => {
                if (kind === "write" || kind === "account-read")
                  account.require();
                return check(scope, ...params);
              },
              catch: (error) => error,
            });
            const sent = yield* send({
              expectedUserId: account.expectedUserId,
            });
            return yield* Effect.try({
              try: () => {
                if (kind === "account-read") account.require();
                return finish(scope, sent);
              },
              catch: (error) => error,
            });
          }),
          signal,
        );
      };
  return {
    pageCall: createCall("any-account"),
    pageDeviceWrite: createCall("device-write"),
    pageWrite: createCall("write"),
    pageAccountRead: createCall("account-read"),
  };
}
