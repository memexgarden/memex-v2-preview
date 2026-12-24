import type { Effect } from "effect";
import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import type { GrantV1Subscriber } from "../entitlements/types";
import type {
  BackendStorageModules,
  BackendServicesModules,
} from "../core/types";
import type { UsersWorkflow } from "../users/types";
import type { BackgroundFunctionTaskTracker } from "../core/handlers/types";
import type { User } from "@supabase/supabase-js";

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
  ): Effect.Effect<InitializeUserOutput, unknown>;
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

export interface InitializeUserInput {
  grantV1Subscriber: GrantV1Subscriber;
  storage: Pick<BackendStorageModules, "auth" | "user">;
  services: BackendServicesModules;
  email: string;
  userId?: string;
  now: number;
  name?: string;
  picture?: string | null;
  password?: string;
  likelyTimeZone?: string | null;
  likelyTimeZoneSource?: string | null;
  signupIpAddress?: string | null;
  signupIpAddressSource?: string | null;
  isClaimablePlaceholder?: boolean;
  xProfileSetup?: {
    apply: UsersWorkflow["xProfileSetup"]["apply"];
    providerId?: string | null;
    providerToken?: string | null;
    twitterHandle?: string | null;
    twitterUserId?: string | null;
    runInline?: boolean;
  };
  backgroundTaskTracker?: BackgroundFunctionTaskTracker;
}

export type UserInitializationOperations = {
  initializeUser: (input: InitializeUserInput) => Promise<User>;
};
