export interface MemexTestOptions {
  skipDataWipe?: boolean;
  setupTestUser?: boolean;
  testUserEmail?: string;
  testUserPassword?: string;
}

const LOCAL_TEST_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function isLocalTestApiUrl(url: string): boolean {
  if (!url.trim()) {
    return false;
  }

  try {
    const parsedUrl = new URL(url);
    return LOCAL_TEST_HOSTS.has(parsedUrl.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function assertLocalTestTarget(url: string): void {
  if (isLocalTestApiUrl(url)) {
    return;
  }

  throw new Error(
    `Refusing to run test setup against non-local API URL "${url}". Start the local stack with "npm run db:start" and try again.`,
  );
}
