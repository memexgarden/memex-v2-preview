import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
export type EncryptedProviderCredential = {
  ciphertext: string;
  iv: string;
};

export interface EncryptedProviderCredentialStatus {
  configured: boolean;
  valid: boolean;
  keyHint: string | null;
  validatedAt: string | null;
  invalidatedAt: string | null;
  errorMessage: string | null;
}

export interface StoredProviderCredential {
  encrypted: EncryptedProviderCredential;
  status: EncryptedProviderCredentialStatus;
}

export interface ProviderCredentialCryptoServiceInterface {
  encryptCredential(credential: string): Promise<EncryptedProviderCredential>;
  decryptCredential(encrypted: EncryptedProviderCredential): Promise<string>;
}

export interface ProviderCredentialStorageInterface {
  getCredential(
    userId: string,
    read?: StorageReadOptions,
  ): Promise<StoredProviderCredential | null>;
  saveCredential(params: {
    userId: string;
    encrypted: EncryptedProviderCredential;
    keyHint: string | null;
    status: "valid" | "invalid";
    validatedAt: string | null;
    invalidatedAt: string | null;
    errorMessage: string | null;
    updatedAt: string;
  }): Promise<void>;
  markCredentialInvalid(params: {
    userId: string;
    errorMessage: string;
    invalidatedAt: string;
    updatedAt: string;
  }): Promise<void>;
  removeCredential(userId: string): Promise<void>;
}

/** The stored credentials of the users for one provider. */
export interface ProviderCredentialsInterface {
  saveValidCredential(params: {
    userId: string;
    credential: string;
    keyHint?: string | null;
  }): Promise<EncryptedProviderCredentialStatus>;
  getCredentialForDispatch(userId: string): Promise<{
    status: EncryptedProviderCredentialStatus;
    credential: string | null;
    credentialIv?: string;
  }>;
  getCredentialStatus(
    userId: string,
  ): Promise<EncryptedProviderCredentialStatus>;
  removeCredential(userId: string): Promise<void>;
}
