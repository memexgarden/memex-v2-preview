import { randomUUID } from "node:crypto";
import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/types";
import { maskOpenRouterApiKey } from "@app/common/features/core/utils/settings/open-router-key-status";
import { OpenRouterCredentialStore } from "@app/common/features/entitlements/utils/open-router-credentials";
import { ProviderCredentialLogic } from "@app/common/features/provider-credentials/logic/provider-credential-logic";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { ProviderCredentialStorage } from "@app/common/features/provider-credentials/storage/provider-credential-storage";
import type { BackendDatabaseClient } from "../../core/database/database";

const ENCRYPTION_KEY = randomUUID();

export function createCredentials(db: BackendDatabaseClient) {
  const crypto = new ProviderCredentialCryptoService({
    encryptionKey: ENCRYPTION_KEY,
    encryptionKeyName: "ENCRYPTION_KEY",
  });
  return new OpenRouterCredentialStore({
    db,
    crypto,
    credentials: new ProviderCredentialLogic({
      storage: new ProviderCredentialStorage({ db, provider: "openrouter" }),
      crypto,
      createKeyHint: maskOpenRouterApiKey,
    }),
  });
}

/** The provider runtime saves an accepted key with this function. */
export async function saveAcceptedKey(
  db: BackendDatabaseClient,
  userId: string,
  billing: OpenRouterBillingCredential,
) {
  const { error } = await db.rpc("save_openrouter_credential", {
    p_user_id: userId,
    p_billing_ciphertext: billing.ciphertext,
    p_billing_iv: billing.iv,
    p_key_hint: billing.keyHint,
    p_runtime_ciphertext: billing.ciphertext,
    p_runtime_iv: billing.iv,
    p_runtime_hint: billing.keyHint,
    p_capabilities: {},
  });
  if (error) throw error;
}
