import {
  X_DEVELOPER_CREDENTIAL_FIELDS,
  type XDeveloperCredentials,
  type XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";

export function createEmptyXDeveloperCredentials(): XDeveloperCredentials {
  return {
    bearerToken: "",
    apiKey: "",
    apiKeySecret: "",
    accessToken: "",
    accessTokenSecret: "",
    clientId: "",
    clientSecret: "",
  };
}

export function createEmptyXDeveloperCredentialStatus(): XDeveloperCredentialStatus {
  return {
    configured: false,
    valid: false,
    fieldHints: {
      bearerToken: null,
      apiKey: null,
      apiKeySecret: null,
      accessToken: null,
      accessTokenSecret: null,
      clientId: null,
      clientSecret: null,
    },
    validatedAt: null,
    invalidatedAt: null,
    errorMessage: null,
  };
}

function maskXDeveloperCredential(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return null;
  return `••••${normalized.slice(-4)}`;
}

export function createXDeveloperCredentialFieldHints(
  credentials: XDeveloperCredentials,
): XDeveloperCredentialStatus["fieldHints"] {
  return Object.fromEntries(
    X_DEVELOPER_CREDENTIAL_FIELDS.map((field) => [
      field,
      maskXDeveloperCredential(credentials[field]),
    ]),
  ) as XDeveloperCredentialStatus["fieldHints"];
}
