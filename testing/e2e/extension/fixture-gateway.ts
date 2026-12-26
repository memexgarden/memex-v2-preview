import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionTestUser } from "./fixture-types.ts";
import type { ExtensionNamespace } from "./namespace.ts";

export interface NamespaceEnvironment {
  DATABASE_URL: string;
  MEMEX_SERVICE_ROLE_KEY: string;
  MEMEX_PUBLISHABLE_KEY: string;
}

export async function namespaceEnvironment(
  namespace: ExtensionNamespace,
): Promise<NamespaceEnvironment> {
  const { localDevelopmentEnvironment } = (await import(
    pathToFileURL(resolve(namespace.repoRoot, "server/launcher/config.mjs"))
      .href
  )) as {
    localDevelopmentEnvironment: (options: {
      homeDir: string;
      portOffset: number;
    }) => Promise<Record<string, string>>;
  };
  const env = await localDevelopmentEnvironment({
    homeDir: namespace.home,
    portOffset: namespace.portOffset,
  });
  const read = (key: keyof NamespaceEnvironment): string => {
    const value = env[key]?.trim();
    if (!value) {
      throw new Error(`The namespace backend has no ${key}`);
    }
    return value;
  };
  return {
    DATABASE_URL: read("DATABASE_URL"),
    MEMEX_SERVICE_ROLE_KEY: read("MEMEX_SERVICE_ROLE_KEY"),
    MEMEX_PUBLISHABLE_KEY: read("MEMEX_PUBLISHABLE_KEY"),
  };
}

export async function gatewayJson<T>(
  namespace: ExtensionNamespace,
  path: string,
  init: RequestInit & { operation: string },
): Promise<T> {
  const response = await fetch(new URL(path, namespace.gatewayOrigin), {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `${init.operation} failed with status ${response.status}: ${text.slice(0, 300)}`,
    );
  }
  return (text ? JSON.parse(text) : null) as T;
}

interface ExtensionTestSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
}

export function signInExtensionTestAccount(
  namespace: ExtensionNamespace,
  env: NamespaceEnvironment,
  user: ExtensionTestUser,
): Promise<ExtensionTestSession> {
  return gatewayJson(namespace, "/api/v1/auth/token?grant_type=password", {
    method: "POST",
    headers: {
      "x-memex-key": env.MEMEX_PUBLISHABLE_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      email: user.email,
      password: user.password,
    }),
    operation: "Test account password sign-in",
  });
}

export async function signInExtensionTestAccountToken(
  ...account: Parameters<typeof signInExtensionTestAccount>
): Promise<string> {
  return (await signInExtensionTestAccount(...account)).access_token;
}
