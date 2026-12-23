import {
  createEmptyXDeveloperCredentialStatus,
  createEmptyXDeveloperCredentials,
  createXDeveloperCredentialFieldHints,
} from "@app/common/features/core/utils/social-media/x-developer-credentials";
import type {
  XDeveloperCredentialStatus,
  XDeveloperCredentials,
} from "@app/common/features/twitter/types";
import type { XDeveloperCredentialStorageInterface } from "./types";
import type {
  EncryptedProviderCredentialStatus,
  ProviderCredentialsInterface,
} from "@app/common/features/provider-credentials/types";

function parseCredentials(value: string): XDeveloperCredentials {
  const parsed = JSON.parse(value) as Partial<XDeveloperCredentials>;
  return {
    ...createEmptyXDeveloperCredentials(),
    ...parsed,
  };
}

function parseFieldHints(
  value: string | null,
): XDeveloperCredentialStatus["fieldHints"] {
  if (!value) {
    return createEmptyXDeveloperCredentialStatus().fieldHints;
  }

  try {
    return {
      ...createEmptyXDeveloperCredentialStatus().fieldHints,
      ...(JSON.parse(value) as XDeveloperCredentialStatus["fieldHints"]),
    };
  } catch {
    return createEmptyXDeveloperCredentialStatus().fieldHints;
  }
}

export class XDeveloperCredentialStorage implements XDeveloperCredentialStorageInterface {
  constructor(
    private readonly deps: { credentials: ProviderCredentialsInterface },
  ) {}

  private mapStatus(
    status: EncryptedProviderCredentialStatus,
  ): XDeveloperCredentialStatus {
    return {
      configured: status.configured,
      valid: status.valid,
      fieldHints: parseFieldHints(status.keyHint),
      validatedAt: status.validatedAt,
      invalidatedAt: status.invalidatedAt,
      errorMessage: status.errorMessage,
    };
  }

  async saveCredentials(params: {
    userId: string;
    credentials: XDeveloperCredentials;
  }): Promise<XDeveloperCredentialStatus> {
    const fieldHints = createXDeveloperCredentialFieldHints(params.credentials);
    const status = await this.deps.credentials.saveValidCredential({
      userId: params.userId,
      credential: JSON.stringify(params.credentials),
      keyHint: JSON.stringify(fieldHints),
    });
    return this.mapStatus(status);
  }

  async getCredentialsForDispatch(userId: string): Promise<{
    status: XDeveloperCredentialStatus;
    credentials: XDeveloperCredentials | null;
  }> {
    const result = await this.deps.credentials.getCredentialForDispatch(userId);
    return {
      status: this.mapStatus(result.status),
      credentials: result.credential
        ? parseCredentials(result.credential)
        : null,
    };
  }

  async getCredentialStatus(
    userId: string,
  ): Promise<XDeveloperCredentialStatus> {
    return this.mapStatus(
      await this.deps.credentials.getCredentialStatus(userId),
    );
  }

  async removeCredentials(userId: string): Promise<void> {
    await this.deps.credentials.removeCredential(userId);
  }
}
