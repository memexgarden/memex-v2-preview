import type { AdminUserAttributes, User } from "@supabase/supabase-js";
import type { JwtPayload } from "jsonwebtoken";
import { z } from "zod";
import {
  asInstanceAuthError,
  createInstanceAuthRequest,
  instanceAuthUser,
  type InstanceAuthError,
} from "../utils/instance-auth";
import { verifyAccessTokenClaimsLocally } from "../utils/local-token-verification";

export type AuthAdminUserResult = {
  user: User | null;
  error: InstanceAuthError | null;
};

export type AuthAdminAccessTokenClaimsResult = {
  userId: string | null;
  claims: JwtPayload | null;
  error: Error | null;
};

export type AuthAdminUsersPage = {
  users: User[];
  page: number;
  totalPages: number | null;
  error: InstanceAuthError | null;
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

export class AuthAdminService implements AuthAdminServiceInterface {
  private readonly request: ReturnType<typeof createInstanceAuthRequest>;

  constructor(private readonly deps: { fetch?: typeof globalThis.fetch }) {
    this.request = createInstanceAuthRequest({ fetch: this.deps.fetch });
  }

  private async requestUser(
    path: string,
    options?: Parameters<typeof this.request>[1],
  ): Promise<AuthAdminUserResult> {
    try {
      const response = await this.request(path, options);
      const { user } = authUserResponse.parse(response);
      return { user, error: null };
    } catch (error) {
      return { user: null, error: asInstanceAuthError(error) };
    }
  }

  async listUsers(options?: {
    page?: number;
    perPage?: number;
  }): Promise<AuthAdminUsersPage> {
    const query = new URLSearchParams();
    if (options?.page !== undefined) query.set("page", String(options.page));
    if (options?.perPage !== undefined)
      query.set("per_page", String(options.perPage));
    const page = options?.page ?? 1;
    try {
      const data = authUsersResponse.parse(
        await this.request(`admin/users?${query}`),
      );
      return {
        users: data.users,
        page: data.page ?? page,
        totalPages: data.total_pages ?? null,
        error: null,
      };
    } catch (error) {
      return {
        users: [],
        page,
        totalPages: null,
        error: asInstanceAuthError(error),
      };
    }
  }

  async deleteUser(userId: string): Promise<void> {
    await this.request(`admin/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
  }

  async getUserForAccessToken(
    accessToken: string,
  ): Promise<AuthAdminUserResult> {
    return this.requestUser("user", { accessToken });
  }

  async verifyAccessTokenClaims(
    accessToken: string,
  ): Promise<AuthAdminAccessTokenClaimsResult> {
    return verifyAccessTokenClaimsLocally(accessToken);
  }

  async getUserById(userId: string): Promise<AuthAdminUserResult> {
    return this.requestUser(`admin/users/${encodeURIComponent(userId)}`);
  }

  async updateUserById(
    userId: string,
    attributes: AdminUserAttributes,
  ): Promise<AuthAdminUserResult> {
    return this.requestUser(`admin/users/${encodeURIComponent(userId)}`, {
      method: "PUT",
      body: attributes,
    });
  }

  async createUser(attributes: {
    email: string;
    emailConfirm: boolean;
    password?: string;
    userMetadata?: Record<string, unknown>;
  }): Promise<AuthAdminUserResult> {
    return this.requestUser("admin/users", {
      method: "POST",
      body: {
        email: attributes.email,
        email_confirm: attributes.emailConfirm,
        user_metadata: attributes.userMetadata,
        ...(attributes.password ? { password: attributes.password } : {}),
      },
    });
  }
}

const authUserResponse = z.union([
  instanceAuthUser.transform((user) => ({ user })),
  z.object({ user: instanceAuthUser }),
]);

const authUsersResponse = z.object({
  users: z.array(instanceAuthUser),
  page: z.number().int().optional(),
  total_pages: z.number().int().optional(),
});
