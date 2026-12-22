import type { ProviderCredentialsInterface } from "@app/common/features/provider-credentials/types";
import type { ElevenLabsCredentialStatus } from "@app/common/features/transcription/elevenlabs-credentials";

export class ElevenLabsCredentialStorage {
  constructor(
    private readonly deps: { credentials: ProviderCredentialsInterface },
  ) {}

  async saveApiKey(params: {
    userId: string;
    apiKey: string;
  }): Promise<ElevenLabsCredentialStatus> {
    return this.deps.credentials.saveValidCredential({
      userId: params.userId,
      credential: params.apiKey,
    });
  }

  async getApiKeyForDispatch(userId: string): Promise<{
    status: ElevenLabsCredentialStatus;
    apiKey: string | null;
  }> {
    const result = await this.deps.credentials.getCredentialForDispatch(userId);
    return {
      status: result.status,
      apiKey: result.credential,
    };
  }

  async getCredentialStatus(
    userId: string,
  ): Promise<ElevenLabsCredentialStatus> {
    return this.deps.credentials.getCredentialStatus(userId);
  }

  async removeApiKey(userId: string): Promise<void> {
    await this.deps.credentials.removeCredential(userId);
  }
}
