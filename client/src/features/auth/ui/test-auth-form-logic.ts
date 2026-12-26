import { Effect } from "effect";
import { vi } from "vitest";

import { AuthPageLogic } from "./logic";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
} from "./logic-types";

/** An auth form Logic with fake services, and every state value it published. */
export function createAuthFormLogic(
  overrides: Partial<AuthPageLogicDependencies> = {},
) {
  const logger = {
    log: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
  const authService = {
    authWithEmailAndPassword: vi.fn(async () => ({ isNewUser: true })),
    sendPasswordResetEmail: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
    fetchSignInMethodsForEmail: vi.fn(async () => [] as string[]),
    signInWithOAuth: vi.fn(async () => undefined),
    readSessionUserId: vi.fn(() => Effect.succeed("account")),
  };
  const onSuccess = vi.fn();
  const logic = new AuthPageLogic({
    services: { logger: logger as never },
    initialInputs: { authService, onSuccess, ...overrides },
  });
  const states: AuthPageLogicState[] = [logic.state];
  logic.subscribe(() => states.push(logic.state));

  return {
    logic,
    logger,
    authService,
    onSuccess,
    /** Each distinct value of one state field, in the order it appeared. */
    history<Key extends keyof AuthPageLogicState>(key: Key) {
      return states
        .map((state) => state[key])
        .filter((value, index, values) => value !== values[index - 1]);
    },
  };
}

export function deferred<Value = void>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
