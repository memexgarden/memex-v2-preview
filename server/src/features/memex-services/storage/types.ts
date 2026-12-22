import type { Effect } from "effect";
import type { MemexServicesCredentialKind } from "@app/common/features/memex-services/contracts";
import type { EncryptedProviderCredential } from "@app/common/features/provider-credentials/types";

export interface MemexServicesStorageInterface {
  connect(params: {
    userId: string;
    instanceId: string;
    tokenDigest: string;
  }): Effect.Effect<void, unknown>;
  resolveUserId(tokenDigest: string): Effect.Effect<string | null, unknown>;
  disconnect(tokenDigest: string): Effect.Effect<void, unknown>;
  readCredentialKind(): Effect.Effect<
    MemexServicesCredentialKind | null,
    unknown
  >;
  readEncryptedCredential(): Effect.Effect<
    EncryptedMemexServicesCredential | null,
    unknown
  >;
  saveEncryptedCredential(
    params: EncryptedMemexServicesCredential,
  ): Effect.Effect<void, unknown>;
  removeCredential(): Effect.Effect<void, unknown>;
}

export type EncryptedMemexServicesCredential = {
  kind: MemexServicesCredentialKind;
  encrypted: EncryptedProviderCredential;
};
