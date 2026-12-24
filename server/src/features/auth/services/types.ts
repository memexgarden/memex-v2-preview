import type { Effect } from "effect";
import type { User, AdminUserAttributes } from "@supabase/supabase-js";
import type { InstanceAuthError } from "../types";
import type { JwtPayload } from "jsonwebtoken";

export interface AuthServiceInterface {
  fetchSignupAvatar(
    sourceUrl: string,
  ): Effect.Effect<SignupAvatarAsset, unknown>;
  refreshGoogleProviderToken(
    refreshToken: string,
  ): Promise<GoogleProviderTokenRefresh>;
}

export type SignupAvatarAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export type GoogleProviderTokenRefresh = {
  accessToken: string;
  refreshToken?: string;
};

export interface AuthAdminServiceInterface {
  listUsers(options?: {
    page?: number;
    perPage?: number;
  }): Promise<AuthAdminUsersPage>;
  deleteUser(userId: string): Promise<void>;
  getUserForAccessToken(accessToken: string): Promise<AuthAdminUserResult>;
  verifyAccessTokenClaims?(
    accessToken: string,
  ): Promise<AuthAdminAccessTokenClaimsResult>;
  getUserById(userId: string): Promise<AuthAdminUserResult>;
  updateUserById(
    userId: string,
    attributes: AdminUserAttributes,
  ): Promise<AuthAdminUserResult>;
  createUser(attributes: {
    email: string;
    emailConfirm: boolean;
    password?: string;
    userMetadata?: Record<string, unknown>;
  }): Promise<AuthAdminUserResult>;
}

export type AuthAdminUsersPage = {
  users: User[];
  page: number;
  totalPages: number | null;
  error: InstanceAuthError | null;
};

export type AuthAdminUserResult = {
  user: User | null;
  error: InstanceAuthError | null;
};

export type AuthAdminAccessTokenClaimsResult = {
  userId: string | null;
  claims: JwtPayload | null;
  error: Error | null;
};
