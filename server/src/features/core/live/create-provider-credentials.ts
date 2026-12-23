import { ProviderCredentialLogic } from "@app/common/features/provider-credentials/logic/provider-credential-logic";
import { ProviderCredentialStorage } from "@app/common/features/provider-credentials/storage/provider-credential-storage";
import type {
  ProviderCredentialCryptoServiceInterface,
  ProviderCredentialsInterface,
} from "@app/common/features/provider-credentials/types";
import type { BackendDatabaseClient } from "../database/database";

/** Makes the access to the stored credentials of one provider. */
export function createProviderCredentials(params: {
  db: BackendDatabaseClient;
  crypto: ProviderCredentialCryptoServiceInterface;
  provider: string;
  createKeyHint: (credential: string) => string | null;
}): ProviderCredentialsInterface {
  return new ProviderCredentialLogic({
    storage: new ProviderCredentialStorage({
      db: params.db,
      provider: params.provider,
    }),
    crypto: params.crypto,
    createKeyHint: params.createKeyHint,
  });
}
