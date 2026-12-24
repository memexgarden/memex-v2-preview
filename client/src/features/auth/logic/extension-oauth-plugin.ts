import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  createExtensionOAuthRequest,
  type ExtensionOAuthRequest,
} from "../utils/extension-oauth-request";

type NoDeps = Record<string, never>;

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
    this.request = createExtensionOAuthRequest();
    return this.request;
  }

  resolve(result?: { isNewUser?: boolean }): void {
    this.request?.resolve(result);
  }
}
