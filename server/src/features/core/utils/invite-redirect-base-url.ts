import { getEnv } from "~/features/core/utils/env";
import { getMemexWebAppOrigin } from "~/features/core/utils/web-app-origin";

function normalizeHttpOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

export function createInviteRedirectBaseUrlReader(): () => string {
  try {
    const origin =
      normalizeHttpOrigin(getEnv("MEMEX_PUBLIC_ORIGIN").trim()) ||
      getMemexWebAppOrigin();
    return () => origin;
  } catch (error) {
    // Keep the configuration error scoped to requests that send invites.
    return () => {
      throw error;
    };
  }
}
