/**
 * Get an environment variable.
 * Returns empty string if not found.
 */
export function getEnv(name: string): string {
  try {
    if (typeof process !== "undefined" && process.env && process.env[name]) {
      return process.env[name]!;
    }
  } catch {
    // Not in Node environment
  }

  return "";
}

/**
 * Get a required environment variable.
 * Throws if not found or empty.
 */
export function requireEnv(name: string): string {
  const value = getEnv(name);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function isEmulator(): boolean {
  return [getEnv("MEMEX_API_URL"), getEnv("LOCAL_MEMEX_URL"), getEnv("API_URL")]
    .filter(Boolean)
    .some((url) => {
      return (
        url.includes("127.0.0.1") ||
        url.includes("localhost") ||
        url.includes("10.0.2.2") ||
        url.includes("0.0.0.0")
      );
    });
}

/**
 * Check if running in test mode.
 */
export function isTestMode(): boolean {
  return getEnv("MEMEX_FUNCTIONS_TEST_MODE") === "true";
}
