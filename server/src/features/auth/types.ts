import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";

export type InitializeUserPayload = {
  providerId?: unknown;
  providerToken?: unknown;
  sharedInviteKey?: unknown;
  clientTimeZone?: unknown;
};

export type InitializeUserOutput = {
  ok: boolean;
  sharedInvite?: ResolveSharedInviteOutput;
};

export interface AuthLogicInterface {
  initializeUser(
    payload: InitializeUserPayload | undefined,
  ): Promise<InitializeUserOutput | Response>;
}

export type OffscreenOAuthRuntimeConfig = {
  authOrigin: string;
  publishableKey: string;
  provider: string;
  scopes: string;
  /** The extension origins that may receive the result. */
  parentOrigins: string[];
};

export interface OffscreenOAuthDocumentLogicInterface {
  buildDocument(config: OffscreenOAuthRuntimeConfig): string;
}

export class InstanceAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
