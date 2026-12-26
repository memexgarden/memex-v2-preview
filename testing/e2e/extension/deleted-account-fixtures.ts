import {
  gatewayJson,
  namespaceEnvironment,
  signInExtensionTestAccount,
} from "./fixture-gateway.ts";
import type { ExtensionTestUser } from "./fixture-types.ts";
import type { ExtensionNamespace } from "./namespace.ts";

/** Deletes the account as its person does in the settings of another device. */
export async function deleteAccountOnAnotherDevice(
  namespace: ExtensionNamespace,
  account: ExtensionTestUser,
): Promise<void> {
  const env = await namespaceEnvironment(namespace);
  const session = await signInExtensionTestAccount(namespace, env, account);
  await gatewayJson(namespace, "/api/v1/functions/delete-user-account", {
    method: "POST",
    headers: {
      "x-memex-key": env.MEMEX_PUBLISHABLE_KEY,
      authorization: `Bearer ${session.access_token}`,
      "content-type": "application/json",
    },
    body: "{}",
    operation: "Account deletion",
  });
}
