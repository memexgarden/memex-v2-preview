import type { User } from "@supabase/supabase-js";
import { MEMEX_API_KEY_HEADER } from "@app/common/features/core/utils/public-endpoints";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { InstanceAuthError } from "../../auth/types";
import type { TestStack } from "../../core/tests/index";

/** Calls the real Memex Auth, and adds the X identity of the sign-in. */
export class TestXSignInAuthService extends AuthAdminService {
  constructor(
    private readonly options: {
      stack: Pick<TestStack, "authApiUrl" | "serviceRoleKey">;
      xAccount: { id: string; handle: string };
      fetch: typeof fetch;
    },
  ) {
    super({});
  }

  private async send<T>(
    path: string,
    method = "GET",
    body?: object,
  ): Promise<T> {
    const { authApiUrl, serviceRoleKey } = this.options.stack;
    const response = await this.options.fetch(`${authApiUrl}/${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: {
        [MEMEX_API_KEY_HEADER]: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        "content-type": "application/json",
      },
    });
    if (!response.ok) {
      throw new InstanceAuthError(await response.text(), response.status);
    }
    return response.json();
  }

  override async listUsers({ page = 1, perPage = 50 } = {}) {
    const { users } = await this.send<{ users: User[] }>(
      `admin/users?page=${page}&per_page=${perPage}`,
    );
    return { users, page, totalPages: null, error: null };
  }

  override async createUser({
    email,
    emailConfirm,
    userMetadata,
  }: Parameters<AuthAdminService["createUser"]>[0]) {
    const user = await this.send<User>("admin/users", "POST", {
      email,
      email_confirm: emailConfirm,
      user_metadata: userMetadata,
    });
    return { user, error: null };
  }

  override async getUserById(userId: string) {
    const account = await this.send<User>(`admin/users/${userId}`);
    const { id, handle } = this.options.xAccount;
    const identity = {
      id,
      identity_id: id,
      user_id: userId,
      provider: "x",
      identity_data: { username: handle },
    };
    return { user: { ...account, identities: [identity] }, error: null };
  }

  override async deleteUser(userId: string) {
    await this.send(`admin/users/${userId}`, "DELETE");
  }
}
