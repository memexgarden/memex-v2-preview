import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  resolvablePromise,
  type Resolvable,
} from "@/features/core/utils/resolvable";

type NoDeps = Record<string, never>;
type ExtensionOAuthResult = { isNewUser?: boolean } | void;

/** The answer that the caller of the last OAuth request waits for. */
export class ExtensionOAuthPlugin extends LogicPlugin<
  NoDeps,
  Record<string, never>
> {
  private pending: Resolvable<ExtensionOAuthResult> | null = null;

  constructor() {
    super({ deps: {}, initialState: {} });
  }

  get pendingResult(): Promise<ExtensionOAuthResult> | null {
    return this.pending;
  }

  /** A new request cancels the one that still waits. */
  start(): void {
    if (this.pending) {
      this.pending.reject(new Error("OAuth request cancelled"));
    }
    this.pending = resolvablePromise();
  }

  resolve(result?: { isNewUser?: boolean }): void {
    this.pending?.resolve(result);
    this.pending = null;
  }

  reject(error: Error): void {
    this.pending?.reject(error);
    this.pending = null;
  }
}
