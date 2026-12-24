import {
  requireOk,
  serviceHeaders,
  type TestAccount,
} from "./fixtures-backend.ts";

/**
 * Prerequisite: the account has a connected AI provider. Stored directly,
 * because the connect form asks the provider to check the key. The credential
 * is no real key, so a scenario cannot send a message with it.
 */
export async function connectAiProvider(
  account: TestAccount,
  provider: "openrouter" | "claude",
): Promise<void> {
  const [path, row] =
    provider === "openrouter"
      ? [
          "rpc/save_openrouter_credential",
          {
            p_user_id: account.id,
            p_billing_ciphertext: "e2e",
            p_billing_iv: "e2e",
            p_key_hint: "e2e",
            p_runtime_ciphertext: "e2e",
            p_runtime_iv: "e2e",
            p_runtime_hint: "e2e",
            p_capabilities: {},
          },
        ]
      : [
          "ai_runtime_connections",
          {
            user_id: account.id,
            provider,
            auth_mode: "subscription",
            credential_ciphertext: "e2e",
            credential_iv: "e2e",
            status: "connected",
          },
        ];
  await requireOk(`/api/v1/rest/${path}`, {
    method: "POST",
    headers: { ...serviceHeaders(), prefer: "return=minimal" },
    body: JSON.stringify(row),
    operation: `Prerequisite ${provider} connection`,
  });
}
