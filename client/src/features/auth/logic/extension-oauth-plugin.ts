import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

type NoDeps = Record<string, never>;
type ExtensionOAuthResult = { isNewUser?: boolean } | void;

/** One OAuth request of the extension, from its start until its answer. */
export class ExtensionOAuthRequest {
  private readonly answer = Promise.withResolvers<ExtensionOAuthResult>();
  private wasReplaced = false;

  constructor() {
    // The answer can come before the caller waits for it.
    this.answer.promise.catch(() => undefined);
  }

  get result(): Promise<ExtensionOAuthResult> {
    return this.answer.promise;
  }

  /** Whether a newer request took the place of this one. */
  get isReplaced(): boolean {
    return this.wasReplaced;
  }

  resolve(result?: ExtensionOAuthResult): void {
    this.answer.resolve(result);
  }

  reject(error: Error): void {
    this.answer.reject(error);
  }

  replace(): void {
    this.wasReplaced = true;
    this.reject(new Error("OAuth request cancelled"));
  }
}

/** The last OAuth request; its caller waits for the answer. */
export class ExtensionOAuthPlugin extends LogicPlugin<
  NoDeps,
  Record<string, never>
> {
  private request: ExtensionOAuthRequest | null = null;

  constructor() {
    super({ deps: {}, initialState: {} });
  }

  get currentRequest(): ExtensionOAuthRequest | null {
    return this.request;
  }

  /** A new request cancels the one that still waits. */
  start(): ExtensionOAuthRequest {
    this.request?.replace();
    this.request = new ExtensionOAuthRequest();
    return this.request;
  }

  resolve(result?: { isNewUser?: boolean }): void {
    this.request?.resolve(result);
  }
}
