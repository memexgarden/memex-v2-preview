import type { ElevenLabsCredentialStatus } from "@app/common/features/transcription/elevenlabs-credentials";

export interface ElevenLabsCredentialStorageInterface {
  saveApiKey(params: {
    userId: string;
    apiKey: string;
  }): Promise<ElevenLabsCredentialStatus>;
  getApiKeyForDispatch(userId: string): Promise<{
    status: ElevenLabsCredentialStatus;
    apiKey: string | null;
  }>;
  getCredentialStatus(userId: string): Promise<ElevenLabsCredentialStatus>;
  removeApiKey(userId: string): Promise<void>;
}
