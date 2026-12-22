import { afterEach, beforeEach, vi } from "vitest";
import type {
  GlobalWithMemexWebRuntimeConfig,
  MemexWebRuntimeConfig,
} from "@app/common/features/self-hosting/runtime-config";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/runtime-config-global";

export const HOSTED_ORIGIN = "https://memex.garden";
export const SELF_HOSTED_ORIGIN = "https://memex.example.com";
export const VALID_CODE_CHALLENGE =
  "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

export function setRuntimePublicOrigin(publicOrigin: string | undefined): void {
  const target = globalThis as GlobalWithMemexWebRuntimeConfig;
  if (publicOrigin === undefined) {
    delete target[MEMEX_RUNTIME_CONFIG_GLOBAL];
    return;
  }
  // The code under test reads only these two values.
  target[MEMEX_RUNTIME_CONFIG_GLOBAL] = {
    publicOrigin,
    publishableKey: "test-publishable-key",
  } as MemexWebRuntimeConfig;
}

export function buildValidAuthorizeSearch(
  overrides: Record<string, string | undefined> = {},
): string {
  const params = new URLSearchParams({
    mode: "oauth-authorize",
    oauthClientName: "Claude",
    oauthClientId: "mcp_client_123",
    oauthRedirectUri: "https://claude.ai/api/mcp/auth_callback",
    oauthResponseType: "code",
    oauthState: "state-abc",
    oauthScope: "api:read api:write",
    oauthCodeChallenge: VALID_CODE_CHALLENGE,
    oauthCodeChallengeMethod: "S256",
    oauthResource: `${HOSTED_ORIGIN}/api/mcp`,
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }
  return `?${params.toString()}`;
}

/** Runs each test of the file on the hosted origin, then restores the page. */
export function useHostedRuntimeConfig(): void {
  const originalRuntimeConfig = (globalThis as GlobalWithMemexWebRuntimeConfig)[
    MEMEX_RUNTIME_CONFIG_GLOBAL
  ];

  beforeEach(() => {
    setRuntimePublicOrigin(HOSTED_ORIGIN);
  });

  afterEach(() => {
    const target = globalThis as GlobalWithMemexWebRuntimeConfig;
    if (originalRuntimeConfig === undefined) {
      delete target[MEMEX_RUNTIME_CONFIG_GLOBAL];
    } else {
      target[MEMEX_RUNTIME_CONFIG_GLOBAL] = originalRuntimeConfig;
    }
    vi.restoreAllMocks();
  });
}
