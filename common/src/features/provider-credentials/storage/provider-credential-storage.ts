import { Effect } from "effect";
import { readDatabaseRow } from "../../core/storage/database-row-read";
import type { CommonDatabaseClient } from "@app/common/features/core/database/database-client-types";
import type {
  EncryptedProviderCredential,
  StoredProviderCredential,
  ProviderCredentialStorageInterface,
} from "../types";

interface ProviderCredentialStorageDeps {
  db: CommonDatabaseClient;
  provider: string;
}

export class ProviderCredentialStorage implements ProviderCredentialStorageInterface {
  constructor(private readonly deps: ProviderCredentialStorageDeps) {}

  getCredential(
    userId: string,
  ): Effect.Effect<StoredProviderCredential | null> {
    return readDatabaseRow((signal) =>
      this.deps.db
        .from("model_provider_credentials")
        .select("*")
        .eq("user_id", userId)
        .eq("provider", this.deps.provider)
        .abortSignal(signal)
        .maybeSingle(),
    ).pipe(
      Effect.map((data) => {
        if (!data) return null;

        return {
          encrypted: {
            ciphertext: data.api_key_ciphertext,
            iv: data.api_key_iv,
          },
          status: {
            configured: true,
            valid: data.status === "valid",
            keyHint: data.key_hint,
            validatedAt: data.validated_at,
            invalidatedAt: data.invalidated_at,
            errorMessage: data.last_error_message,
          },
        };
      }),
    );
  }

  async saveCredential(params: {
    userId: string;
    encrypted: EncryptedProviderCredential;
    keyHint: string | null;
    status: "valid" | "invalid";
    validatedAt: string | null;
    invalidatedAt: string | null;
    errorMessage: string | null;
    updatedAt: string;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("model_provider_credentials")
      .upsert(
        {
          user_id: params.userId,
          provider: this.deps.provider,
          api_key_ciphertext: params.encrypted.ciphertext,
          api_key_iv: params.encrypted.iv,
          key_hint: params.keyHint,
          status: params.status,
          validated_at: params.validatedAt,
          invalidated_at: params.invalidatedAt,
          last_error_message: params.errorMessage,
          updated_at: params.updatedAt,
        },
        { onConflict: "user_id,provider" },
      );
    if (error) throw error;
  }

  async markCredentialInvalid(params: {
    userId: string;
    errorMessage: string;
    invalidatedAt: string;
    updatedAt: string;
  }): Promise<void> {
    const { error } = await this.deps.db
      .from("model_provider_credentials")
      .update({
        status: "invalid",
        invalidated_at: params.invalidatedAt,
        last_error_message: params.errorMessage,
        updated_at: params.updatedAt,
      })
      .eq("user_id", params.userId)
      .eq("provider", this.deps.provider);
    if (error) throw error;
  }

  async removeCredential(userId: string): Promise<void> {
    const { error } = await this.deps.db
      .from("model_provider_credentials")
      .delete()
      .eq("user_id", userId)
      .eq("provider", this.deps.provider);
    if (error) throw error;
  }
}
