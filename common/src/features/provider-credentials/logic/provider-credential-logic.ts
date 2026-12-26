import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  EncryptedProviderCredentialStatus,
  ProviderCredentialCryptoServiceInterface,
  ProviderCredentialStorageInterface,
  ProviderCredentialsInterface,
} from "../types";

function emptyCredentialStatus(): EncryptedProviderCredentialStatus {
  return {
    configured: false,
    valid: false,
    keyHint: null,
    validatedAt: null,
    invalidatedAt: null,
    errorMessage: null,
  };
}

interface ProviderCredentialLogicDeps {
  storage: ProviderCredentialStorageInterface;
  crypto: ProviderCredentialCryptoServiceInterface;
  createKeyHint: (credential: string) => string | null;
}

export class ProviderCredentialLogic
  extends Logic<ProviderCredentialLogicDeps, Record<string, never>>
  implements ProviderCredentialsInterface
{
  constructor(deps: ProviderCredentialLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveCredential(params: {
    userId: string;
    credential: string;
    status: "valid" | "invalid";
    errorMessage?: string | null;
    keyHint?: string | null;
  }): Promise<EncryptedProviderCredentialStatus> {
    const {
      userId,
      credential,
      keyHint: hint,
      status: validity,
      errorMessage,
    } = params;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const keyHint = hint ?? this.deps.createKeyHint(credential);
        const encrypted = yield* Effect.promise(() =>
          this.deps.crypto.encryptCredential(credential),
        );
        const now = new Date().toISOString();
        const isValid = validity === "valid";
        const status: EncryptedProviderCredentialStatus = {
          configured: true,
          valid: isValid,
          keyHint,
          validatedAt: isValid ? now : null,
          invalidatedAt: isValid ? null : now,
          errorMessage: errorMessage ?? null,
        };

        yield* Effect.promise(() =>
          this.deps.storage.saveCredential({
            userId,
            encrypted,
            keyHint,
            status: validity,
            validatedAt: status.validatedAt,
            invalidatedAt: status.invalidatedAt,
            errorMessage: status.errorMessage,
            updatedAt: now,
          }),
        );
        return status;
      }).pipe(Effect.uninterruptible),
    );
  }

  async saveValidCredential(params: {
    userId: string;
    credential: string;
    keyHint?: string | null;
  }): Promise<EncryptedProviderCredentialStatus> {
    return this.saveCredential({ ...params, status: "valid" });
  }

  getCredentialForDispatch(userId: string): Promise<{
    status: EncryptedProviderCredentialStatus;
    credential: string | null;
    credentialIv?: string;
  }> {
    const signal = this.signal;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const stored = yield* Effect.promise((requestSignal) =>
          this.deps.storage.getCredential(userId, requestSignal),
        );
        if (!stored) {
          return { status: emptyCredentialStatus(), credential: null };
        }

        signal.throwIfAborted();
        return {
          status: stored.status,
          credentialIv: stored.encrypted.iv,
          credential: stored.status.valid
            ? yield* Effect.promise(() =>
                this.deps.crypto.decryptCredential(stored.encrypted),
              )
            : null,
        };
      }),
      { signal },
    );
  }

  getCredentialStatus(
    userId: string,
  ): Promise<EncryptedProviderCredentialStatus> {
    const signal = this.signal;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const stored = yield* Effect.promise((requestSignal) =>
          this.deps.storage.getCredential(userId, requestSignal),
        );
        return stored?.status ?? emptyCredentialStatus();
      }),
      { signal },
    );
  }

  async markCredentialInvalid(params: {
    userId: string;
    errorMessage: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.deps.storage.markCredentialInvalid({
      ...params,
      invalidatedAt: now,
      updatedAt: now,
    });
  }

  async removeCredential(userId: string): Promise<void> {
    await this.deps.storage.removeCredential(userId);
  }
}
