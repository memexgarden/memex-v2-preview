import {
  arrayBufferToBase64,
  base64ToBytes,
} from "@app/common/features/core/utils/blob-utils";
import type {
  EncryptedProviderCredential,
  ProviderCredentialCryptoServiceInterface,
} from "../types";

type ProviderCryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
type CachedEncryptionKey = {
  secret: string;
  promise: Promise<ProviderCryptoKey>;
};

let cachedEncryptionKey: CachedEncryptionKey | null = null;

interface ProviderCredentialCryptoServiceDeps {
  encryptionKey: string;
  encryptionKeyName: string;
}

export class ProviderCredentialCryptoService implements ProviderCredentialCryptoServiceInterface {
  constructor(private readonly deps: ProviderCredentialCryptoServiceDeps) {}

  private async getEncryptionKey(): Promise<ProviderCryptoKey> {
    const { encryptionKey, encryptionKeyName } = this.deps;
    if (!encryptionKey.trim()) {
      throw new Error(
        `${encryptionKeyName} is required to store provider credentials`,
      );
    }
    if (cachedEncryptionKey?.secret !== encryptionKey) {
      cachedEncryptionKey = {
        secret: encryptionKey,
        promise: crypto.subtle
          .digest("SHA-256", new TextEncoder().encode(encryptionKey))
          .then((digest) =>
            crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
              "encrypt",
              "decrypt",
            ]),
          ),
      };
    }
    return cachedEncryptionKey.promise;
  }

  async encryptCredential(
    credential: string,
  ): Promise<EncryptedProviderCredential> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(credential);
    const key = await this.getEncryptionKey();
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: iv.buffer.slice(
          iv.byteOffset,
          iv.byteOffset + iv.byteLength,
        ) as ArrayBuffer,
      },
      key,
      encoded.buffer.slice(
        encoded.byteOffset,
        encoded.byteOffset + encoded.byteLength,
      ) as ArrayBuffer,
    );
    return {
      ciphertext: arrayBufferToBase64(ciphertext),
      iv: arrayBufferToBase64(iv),
    };
  }

  async decryptCredential(
    encrypted: EncryptedProviderCredential,
  ): Promise<string> {
    const key = await this.getEncryptionKey();
    const iv = base64ToBytes(encrypted.iv);
    const ciphertext = base64ToBytes(encrypted.ciphertext);
    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv.buffer.slice(
          iv.byteOffset,
          iv.byteOffset + iv.byteLength,
        ) as ArrayBuffer,
      },
      key,
      ciphertext.buffer.slice(
        ciphertext.byteOffset,
        ciphertext.byteOffset + ciphertext.byteLength,
      ) as ArrayBuffer,
    );
    return new TextDecoder().decode(decrypted);
  }
}
