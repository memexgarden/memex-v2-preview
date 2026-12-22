import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { MemexServicesCredential } from "@app/common/features/memex-services/contracts";
import type { MemexServicesCredentialKind } from "@app/common/features/memex-services/types";
import type { ProviderCredentialCryptoServiceInterface } from "@app/common/features/provider-credentials/types";
import type { MemexServicesStorageInterface } from "../storage/types";

type Dependencies = {
  storage: Pick<
    MemexServicesStorageInterface,
    | "readCredentialKind"
    | "readEncryptedCredential"
    | "saveEncryptedCredential"
    | "removeCredential"
  >;
  services: {
    crypto: ProviderCredentialCryptoServiceInterface;
  };
};

export class MemexServicesCredentialLogic extends Logic<
  Dependencies,
  Record<string, never>
> {
  constructor(deps: Dependencies) {
    super({ deps, initialState: {} });
  }

  readCredentialKind(): Effect.Effect<
    MemexServicesCredentialKind | null,
    unknown
  > {
    return this.deps.storage.readCredentialKind();
  }

  readCredential(): Effect.Effect<MemexServicesCredential | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const stored = yield* this.deps.storage.readEncryptedCredential();
      if (!stored) return null;
      const value = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.crypto.decryptCredential(stored.encrypted),
        catch: (error) => error,
      });
      return { kind: stored.kind, value };
    });
  }

  saveCredential(
    credential: MemexServicesCredential,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const encrypted = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.crypto.encryptCredential(credential.value),
        catch: (error) => error,
      });
      yield* this.deps.storage.saveEncryptedCredential({
        kind: credential.kind,
        encrypted,
      });
    });
  }

  removeCredential(): Effect.Effect<void, unknown> {
    return this.deps.storage.removeCredential();
  }
}
