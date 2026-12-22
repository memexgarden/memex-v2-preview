/**
 * How a self-hosted server signs in to memex.garden: the token that the
 * sign-in frame creates, usable only for these services, or an account API key.
 */
export type MemexServicesCredentialKind = "instance-token" | "api-key";
