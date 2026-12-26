import type { Effect } from "effect";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ProviderRuntimeEnv } from "../../core/utils/env";
import type { EncryptedValue } from "../../core/utils/encryption";
import type {
  ChatgptIdentityServiceInterface,
  ClaudeIdentityServiceInterface,
  GrokIdentityServiceInterface,
} from "../types";
import {
  connectChatgptLogin,
  connectSubscriptionLogin,
  getLoginSubjects,
  saveLoginContact,
} from "../utils/login-accounts";
import type { SubscriptionAuthCoordinator } from "../utils/subscription-auth-coordinator";
import {
  CHATGPT_IDENTITY_PROVIDER,
  ChatgptLoginBridge,
} from "./chatgpt-login-bridge";
import {
  CLAUDE_IDENTITY_PROVIDER,
  ClaudeLoginBridge,
} from "./claude-login-bridge";
import { GROK_IDENTITY_PROVIDER, GrokLoginBridge } from "./grok-login-bridge";

interface LoginBridge {
  /** Answers the request when it belongs to this login. */
  handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Effect.Effect<boolean, unknown>;
  /** Connects the accounts of logins that this user finished. */
  claimForUser(userId: string): Effect.Effect<void, unknown>;
}

/** The provider logins that this installation has turned on. */
export function createLoginBridges(params: {
  env: Pick<
    ProviderRuntimeEnv,
    | "authCallbackUrl"
    | "additionalAuthCallbackUrls"
    | "chatgptLogin"
    | "claudeLogin"
    | "grokLogin"
  >;
  subscriptionAuth: Pick<
    SubscriptionAuthCoordinator,
    "start" | "get" | "cancel" | "submitCode"
  >;
  encryption: {
    encryptText(value: string): EncryptedValue;
    decryptText(value: EncryptedValue): string;
  };
  identities: {
    chatgpt: ChatgptIdentityServiceInterface;
    claude: ClaudeIdentityServiceInterface;
    grok: GrokIdentityServiceInterface;
  };
  accounts: Parameters<typeof connectChatgptLogin>[0] &
    Parameters<typeof connectSubscriptionLogin>[0] & {
      authAdmin: Parameters<typeof getLoginSubjects>[0] &
        Parameters<typeof saveLoginContact>[0];
    };
}): LoginBridge[] {
  const { env, subscriptionAuth, encryption, identities, accounts } = params;
  const { authAdmin } = accounts;
  const shared = {
    callbackUrl: env.authCallbackUrl,
    additionalCallbackUrls: env.additionalAuthCallbackUrls,
    start: (login: Parameters<typeof subscriptionAuth.start>[0]) =>
      subscriptionAuth.start(login),
    get: (userId: string, id: string) => subscriptionAuth.get(userId, id),
    cancel: (userId: string, id: string) => subscriptionAuth.cancel(userId, id),
    encrypt: (credential: string) => encryption.encryptText(credential),
    decrypt: (credential: EncryptedValue) => encryption.decryptText(credential),
    saveContact: (
      userId: string,
      identity: Parameters<typeof saveLoginContact>[2],
    ) => saveLoginContact(authAdmin, userId, identity),
  };
  const bridges: LoginBridge[] = [];
  if (env.chatgptLogin) {
    bridges.push(
      new ChatgptLoginBridge({
        ...env.chatgptLogin,
        ...shared,
        verify: (credential, startedAt) =>
          identities.chatgpt.verifyLogin(credential, startedAt),
        getSubjects: (userId) =>
          getLoginSubjects(authAdmin, userId, CHATGPT_IDENTITY_PROVIDER),
        connect: (userId, credential, save) =>
          connectChatgptLogin(accounts, { userId, credential, save }),
      }),
    );
  }
  if (env.claudeLogin) {
    bridges.push(
      new ClaudeLoginBridge({
        ...env.claudeLogin,
        ...shared,
        submitCode: (userId, id, code) =>
          subscriptionAuth.submitCode(userId, id, code),
        verify: (credential) => identities.claude.verifyLogin(credential),
        getSubjects: (userId) =>
          getLoginSubjects(authAdmin, userId, CLAUDE_IDENTITY_PROVIDER),
        connect: (userId, credential, save) =>
          connectSubscriptionLogin(accounts, {
            userId,
            credential,
            save,
            provider: "claude",
            displayName: "Claude",
          }),
      }),
    );
  }
  if (env.grokLogin) {
    bridges.push(
      new GrokLoginBridge({
        ...env.grokLogin,
        ...shared,
        verify: (credential) => identities.grok.verifyLogin(credential),
        getSubjects: (userId) =>
          getLoginSubjects(authAdmin, userId, GROK_IDENTITY_PROVIDER),
        connect: (userId, credential, save) =>
          connectSubscriptionLogin(accounts, {
            userId,
            credential,
            save,
            provider: "grok",
            displayName: "Grok",
          }),
      }),
    );
  }
  return bridges;
}
