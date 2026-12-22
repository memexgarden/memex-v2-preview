export type LegacyImageAnalysis = Record<string, { description: string }>;
export type LegacyTwitterMediaShape = {
  text?: unknown;
  media?: unknown;
  images?: unknown;
  videos?: unknown;
  image_analysis?: unknown;
};

export const X_DEVELOPER_CREDENTIAL_FIELDS = [
  "bearerToken",
  "apiKey",
  "apiKeySecret",
  "accessToken",
  "accessTokenSecret",
  "clientId",
  "clientSecret",
] as const;

// The values a user enters to run all of their X work on their own app. The
// app-only token is derived from the API key and secret.
export const X_OWN_KEY_REQUIRED_FIELDS = [
  "apiKey",
  "apiKeySecret",
  "accessToken",
  "accessTokenSecret",
] as const satisfies readonly (typeof X_DEVELOPER_CREDENTIAL_FIELDS)[number][];

type XDeveloperCredentialField = (typeof X_DEVELOPER_CREDENTIAL_FIELDS)[number];

export type XDeveloperCredentials = Record<XDeveloperCredentialField, string>;

export type XDeveloperCredentialInput = Partial<XDeveloperCredentials>;

export interface XDeveloperCredentialStatus {
  configured: boolean;
  valid: boolean;
  fieldHints: Record<XDeveloperCredentialField, string | null>;
  validatedAt: string | null;
  invalidatedAt: string | null;
  errorMessage: string | null;
}
