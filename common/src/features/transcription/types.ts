export type TranscriptionQuality = "cheap" | "standard" | "premium";

export type TranscriptionProvider = "groq" | "xai" | "elevenlabs";

export interface ElevenLabsCredentialStatus {
  configured: boolean;
  valid: boolean;
  keyHint: string | null;
  validatedAt: string | null;
  invalidatedAt: string | null;
  errorMessage: string | null;
}
