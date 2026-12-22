/**
 * How a self-hosted server signs in to memex.garden: the token that the
 * sign-in frame creates, usable only for these services, or an account API key.
 */
export type MemexServicesCredentialKind = "instance-token" | "api-key";

/** The OpenRouter endpoints that memex.garden calls for an instance without its own key. Streams are not among them. */
export const MEMEX_SERVICES_OPENROUTER_PATHS = [
  "v1/chat/completions",
  "alpha/decisions",
] as const;

export type MemexServicesOpenRouterPath =
  (typeof MEMEX_SERVICES_OPENROUTER_PATHS)[number];

/** OpenRouter's answer as memex.garden got it, so the instance handles an error as if it had called OpenRouter. */
export type MemexServicesOpenRouterResponse = { status: number; body: unknown };

export type MemexServicesEmbeddingInput =
  | string
  | string[]
  | Array<{
      content: Array<{ type: "image_url"; image_url: { url: string } }>;
    }>;

export type MemexServicesCredential = {
  kind: MemexServicesCredentialKind;
  value: string;
};

export type MemexServicesErrorCode =
  "MEMEX_SERVICES_NOT_CONNECTED" | "MEMEX_SERVICES_INSUFFICIENT_CREDITS";
