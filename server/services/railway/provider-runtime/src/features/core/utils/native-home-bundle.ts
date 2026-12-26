import { Effect } from "effect";
import {
  IncompleteSubscriptionCredentialError,
  InvalidSubscriptionCredentialError,
} from "../../provider-state/types";
import { attempt } from "./attempt";
import { runRuntimeEffect } from "./runtime-scope";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { MUSE_AUTH_FILE } from "../../provider-execution/types";

interface NativeHomeBundle {
  version: 1;
  files: Array<{ path: string; content: string }>;
}

export function serializeNativeHome(root: string): Promise<string> {
  const visit = (
    directory: string,
  ): Effect.Effect<NativeHomeBundle["files"], unknown> =>
    Effect.gen(function* () {
      const files: NativeHomeBundle["files"] = [];
      const entries = yield* attempt(() =>
        readdir(directory, { withFileTypes: true }),
      );
      for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...(yield* visit(path)));
        else if (entry.isFile()) {
          const content = yield* attempt(() => readFile(path));
          files.push({
            path: relative(root, path),
            content: content.toString("base64"),
          });
        }
      }
      return files;
    });
  return runRuntimeEffect(
    visit(root).pipe(
      Effect.map((files) =>
        JSON.stringify({ version: 1, files } satisfies NativeHomeBundle),
      ),
    ),
  );
}

export function restoreNativeHomeBundle(
  serialized: string,
  destination: string,
): Promise<void> {
  return runRuntimeEffect(
    Effect.gen(function* () {
      const { files } = yield* attempt(() => readBundle(serialized));
      const isUnsafe = ({ path }: NativeHomeBundle["files"][number]) =>
        !path || path.startsWith("/") || path.split(/[\\/]/).includes("..");
      if (files.some(isUnsafe)) {
        return yield* Effect.fail(
          new Error("Subscription credential bundle contains an unsafe path"),
        );
      }
      for (const file of files) {
        const target = join(destination, file.path);
        yield* attempt(() => mkdir(dirname(target), { recursive: true }));
        yield* attempt(() =>
          writeFile(target, Buffer.from(file.content, "base64")),
        );
      }
    }),
  );
}

function readBundle(serialized: string): NativeHomeBundle {
  let bundle: NativeHomeBundle | null;
  try {
    bundle = JSON.parse(serialized) as NativeHomeBundle | null;
  } catch {
    // The message of the parser can quote the credential.
    throw new Error("Subscription credential bundle is invalid");
  }
  if (bundle?.version !== 1 || !Array.isArray(bundle.files)) {
    throw new Error("Subscription credential bundle is invalid");
  }
  return bundle;
}

function captureCredentialFile(params: {
  provider: string;
  path: string;
  serialized: string;
  nativeHome: string;
  update: (file: {
    bundle: NativeHomeBundle;
    content: string;
    credentials: unknown;
  }) => string;
}): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const file = yield* Effect.tryPromise({
      try: () => readFile(join(params.nativeHome, params.path)),
      catch: (error) => error,
    });
    const credentials = yield* Effect.try({
      try: (): unknown => JSON.parse(file.toString()),
      // The message of the parser can quote the credential.
      catch: () =>
        new IncompleteSubscriptionCredentialError(
          `${params.provider} subscription credentials file is not complete JSON`,
        ),
    });
    return yield* Effect.try({
      try: () =>
        params.update({
          bundle: readBundle(params.serialized),
          content: file.toString("base64"),
          credentials,
        }),
      catch: (error) => error,
    });
  });
}

export function captureCodexCredential(
  serialized: string,
  nativeHome: string,
): Effect.Effect<string, unknown> {
  return captureCredentialFile({
    provider: "Codex",
    path: "auth.json",
    serialized,
    nativeHome,
    update: ({ bundle, content, credentials }) => {
      const auth = credentials as {
        tokens?: { access_token?: unknown; refresh_token?: unknown };
      };
      if (
        typeof auth.tokens?.access_token !== "string" ||
        !auth.tokens.access_token.trim() ||
        typeof auth.tokens?.refresh_token !== "string" ||
        !auth.tokens.refresh_token.trim()
      ) {
        throw new InvalidSubscriptionCredentialError(
          "Codex subscription credentials are invalid",
        );
      }
      const existing = bundle.files.find((file) => file.path === "auth.json");
      if (!existing) {
        throw new Error("Codex subscription credential is missing auth.json");
      }
      if (existing.content === content) return serialized;
      return JSON.stringify({
        ...bundle,
        files: bundle.files.map((file) =>
          file.path === "auth.json" ? { ...file, content } : file,
        ),
      } satisfies NativeHomeBundle);
    },
  });
}

function assertValidClaudeOAuth(oauth: unknown): void {
  const record =
    oauth && typeof oauth === "object" && !Array.isArray(oauth)
      ? (oauth as Record<string, unknown>)
      : undefined;
  if (
    typeof record?.accessToken !== "string" ||
    !record.accessToken.trim() ||
    typeof record?.refreshToken !== "string" ||
    !record.refreshToken.trim() ||
    typeof record?.expiresAt !== "number" ||
    !Number.isFinite(record.expiresAt) ||
    record.expiresAt <= 0
  ) {
    throw new InvalidSubscriptionCredentialError(
      "Claude subscription credentials are invalid",
    );
  }
}

export function captureClaudeCredential(
  serialized: string,
  nativeHome: string,
): Effect.Effect<string, unknown> {
  return captureCredentialFile({
    provider: "Claude",
    path: ".credentials.json",
    serialized,
    nativeHome,
    update: ({ bundle, content, credentials }) => {
      const auth = credentials as { claudeAiOauth?: unknown } | null;
      assertValidClaudeOAuth(auth?.claudeAiOauth);

      const existing = bundle.files.find(
        (file) => file.path === ".credentials.json",
      );
      if (existing?.content === content) return serialized;
      const files = existing
        ? bundle.files.map((file) =>
            file.path === ".credentials.json" ? { ...file, content } : file,
          )
        : [...bundle.files, { path: ".credentials.json", content }];
      return JSON.stringify({
        version: bundle.version,
        files,
      } satisfies NativeHomeBundle);
    },
  });
}

export function captureMuseCredential(
  serialized: string,
  nativeHome: string,
): Effect.Effect<string, unknown> {
  return captureCredentialFile({
    provider: "Muse",
    path: MUSE_AUTH_FILE,
    serialized,
    nativeHome,
    update: ({ bundle, content, credentials: auth }) => {
      const existing = bundle.files.find(
        (file) => file.path === MUSE_AUTH_FILE,
      );
      if (!existing)
        throw new Error("Muse subscription credential file is missing");
      if (!auth || typeof auth !== "object" || Array.isArray(auth))
        throw new Error("Muse subscription credentials are invalid");
      if (existing.content === content) return serialized;
      return JSON.stringify({
        ...bundle,
        files: bundle.files.map((file) =>
          file.path === MUSE_AUTH_FILE ? { ...file, content } : file,
        ),
      } satisfies NativeHomeBundle);
    },
  });
}

const CLI_LOGINS = {
  grok: {
    path: "auth.json",
    isComplete: (login: object) =>
      Object.values(login).some((entry) => hasText(entry?.key)),
  },
  kimi: {
    path: "credentials/kimi-code.json",
    isComplete: (login: object) =>
      "access_token" in login && hasText(login.access_token),
  },
};

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

/** Takes only the login, because the CLI also writes caches in its home. */
export function captureCliLogin(params: {
  provider: keyof typeof CLI_LOGINS;
  serialized: string;
  nativeHome: string;
}): Effect.Effect<string, unknown> {
  const { provider, serialized, nativeHome } = params;
  const { path, isComplete } = CLI_LOGINS[provider];
  return captureCredentialFile({
    provider,
    path,
    serialized,
    nativeHome,
    update: ({ bundle, content, credentials }) => {
      if (
        !credentials ||
        typeof credentials !== "object" ||
        !isComplete(credentials)
      ) {
        throw new InvalidSubscriptionCredentialError(
          `${provider} subscription credentials are invalid`,
        );
      }
      const existing = bundle.files.find((file) => file.path === path);
      if (existing?.content === content) return serialized;
      return JSON.stringify({
        version: bundle.version,
        files: [
          ...bundle.files.filter((file) => file !== existing),
          { path, content },
        ],
      } satisfies NativeHomeBundle);
    },
  }).pipe(
    Effect.mapError((error) =>
      error instanceof Error && "code" in error && error.code === "ENOENT"
        ? new InvalidSubscriptionCredentialError(
            `${provider} subscription credentials were removed`,
          )
        : error,
    ),
  );
}

export interface ClaudeOAuthCredential {
  accessToken?: string;
  refreshToken: string;
  expiresAt?: number;
  scopes?: string[];
  clientId?: string;
}

const CODEX_PROACTIVE_REFRESH_INTERVAL_MS = 8 * 24 * 60 * 60 * 1_000;

function parseJwtExpMs(token: unknown): number | undefined {
  if (typeof token !== "string") return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const claims = JSON.parse(
      Buffer.from(parts[1], "base64url").toString(),
    ) as { exp?: unknown };
    return typeof claims.exp === "number" &&
      Number.isFinite(claims.exp) &&
      claims.exp > 0
      ? claims.exp * 1_000
      : undefined;
  } catch {
    return undefined;
  }
}

export function readClaudeOAuthCredential(
  serialized: string,
): ClaudeOAuthCredential {
  const bundle = readBundle(serialized);
  const file = bundle.files.find((entry) => entry.path === ".credentials.json");
  if (!file) {
    throw new Error(
      "Claude connection requires authentication: credentials file is missing",
    );
  }
  let credentials: Record<string, unknown>;
  try {
    credentials = JSON.parse(
      Buffer.from(file.content, "base64").toString(),
    ) as Record<string, unknown>;
  } catch {
    throw new Error(
      "Claude connection requires authentication: credentials file is invalid",
    );
  }
  const oauth =
    credentials?.claudeAiOauth &&
    typeof credentials.claudeAiOauth === "object" &&
    !Array.isArray(credentials.claudeAiOauth)
      ? (credentials.claudeAiOauth as Record<string, unknown>)
      : undefined;
  const refreshToken =
    typeof oauth?.refreshToken === "string" ? oauth.refreshToken.trim() : "";
  if (!refreshToken) {
    throw new Error(
      "Claude connection requires authentication: refresh token is missing",
    );
  }
  const scopes = Array.isArray(oauth?.scopes)
    ? oauth.scopes.filter(
        (entry): entry is string =>
          typeof entry === "string" && entry.trim().length > 0,
      )
    : undefined;
  return {
    accessToken:
      typeof oauth?.accessToken === "string" && oauth.accessToken.trim()
        ? oauth.accessToken.trim()
        : undefined,
    refreshToken,
    expiresAt:
      typeof oauth?.expiresAt === "number" &&
      Number.isFinite(oauth.expiresAt) &&
      oauth.expiresAt > 0
        ? oauth.expiresAt
        : undefined,
    scopes: scopes && scopes.length > 0 ? scopes : undefined,
    clientId:
      typeof oauth?.clientId === "string" && oauth.clientId.trim()
        ? oauth.clientId.trim()
        : undefined,
  };
}

export function replaceClaudeOAuthCredential(
  serialized: string,
  updates: {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    refreshTokenExpiresAt?: number;
    scopes?: string[];
  },
): string {
  const bundle = readBundle(serialized);
  const existing = bundle.files.find(
    (entry) => entry.path === ".credentials.json",
  );
  const credentials = existing
    ? (JSON.parse(Buffer.from(existing.content, "base64").toString()) as Record<
        string,
        unknown
      >)
    : {};
  const existingOauth =
    credentials.claudeAiOauth &&
    typeof credentials.claudeAiOauth === "object" &&
    !Array.isArray(credentials.claudeAiOauth)
      ? (credentials.claudeAiOauth as Record<string, unknown>)
      : {};
  const nextOauth: Record<string, unknown> = {
    ...existingOauth,
    accessToken: updates.accessToken,
    refreshToken: updates.refreshToken,
    expiresAt: updates.expiresAt,
    ...(updates.refreshTokenExpiresAt !== undefined
      ? { refreshTokenExpiresAt: updates.refreshTokenExpiresAt }
      : {}),
    ...(updates.scopes !== undefined ? { scopes: updates.scopes } : {}),
  };
  assertValidClaudeOAuth(nextOauth);
  const nextContent = Buffer.from(
    JSON.stringify({
      ...credentials,
      claudeAiOauth: nextOauth,
    }),
  ).toString("base64");
  if (existing?.content === nextContent) return serialized;
  const files = existing
    ? bundle.files.map((file) =>
        file.path === ".credentials.json"
          ? { ...file, content: nextContent }
          : file,
      )
    : [...bundle.files, { path: ".credentials.json", content: nextContent }];
  return JSON.stringify({
    version: bundle.version,
    files,
  } satisfies NativeHomeBundle);
}

function claudeCredentialExpiresAt(serialized: string): number | undefined {
  try {
    const bundle = JSON.parse(serialized) as NativeHomeBundle;
    const file = bundle.files?.find(
      (entry) => entry.path === ".credentials.json",
    );
    if (!file) return undefined;
    const credentials = JSON.parse(
      Buffer.from(file.content, "base64").toString(),
    );
    const expiresAt = credentials?.claudeAiOauth?.expiresAt;
    return typeof expiresAt === "number" &&
      Number.isFinite(expiresAt) &&
      expiresAt > 0
      ? expiresAt
      : undefined;
  } catch {
    return undefined;
  }
}

function codexCredentialExpiresAt(serialized: string): number | undefined {
  try {
    const bundle = JSON.parse(serialized) as NativeHomeBundle;
    const file = bundle.files?.find((entry) => entry.path === "auth.json");
    if (!file) return undefined;
    const auth = JSON.parse(Buffer.from(file.content, "base64").toString()) as {
      tokens?: { access_token?: unknown };
    };
    const accessExpMs = parseJwtExpMs(auth.tokens?.access_token);
    const renewedAt = codexTokensRenewedAt(serialized);
    const proactiveRefreshAt =
      renewedAt === undefined
        ? undefined
        : renewedAt + CODEX_PROACTIVE_REFRESH_INTERVAL_MS;
    if (accessExpMs !== undefined && proactiveRefreshAt !== undefined) {
      return Math.min(accessExpMs, proactiveRefreshAt);
    }
    return accessExpMs ?? proactiveRefreshAt;
  } catch {
    return undefined;
  }
}

export function subscriptionCredentialExpiresAt(
  provider: "claude" | "codex" | "muse",
  serialized: string,
): number | undefined {
  if (provider === "claude") return claudeCredentialExpiresAt(serialized);
  if (provider === "codex") return codexCredentialExpiresAt(serialized);
  return undefined;
}

export function readSubscriptionRefreshToken(
  provider: "claude" | "codex" | "muse",
  serialized: string,
): string | undefined {
  try {
    const bundle = JSON.parse(serialized) as NativeHomeBundle;
    if (provider === "claude") {
      const file = bundle.files?.find(
        (entry) => entry.path === ".credentials.json",
      );
      if (!file) return undefined;
      const credentials = JSON.parse(
        Buffer.from(file.content, "base64").toString(),
      );
      const token = credentials?.claudeAiOauth?.refreshToken;
      return typeof token === "string" && token.trim()
        ? token.trim()
        : undefined;
    }
    if (provider === "codex") {
      const file = bundle.files?.find((entry) => entry.path === "auth.json");
      if (!file) return undefined;
      const auth = JSON.parse(Buffer.from(file.content, "base64").toString());
      const token = auth?.tokens?.refresh_token;
      return typeof token === "string" && token.trim()
        ? token.trim()
        : undefined;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** When Codex got these tokens, at the login or at a renewal. */
export function codexTokensRenewedAt(serialized: string): number | undefined {
  try {
    const bundle = JSON.parse(serialized) as NativeHomeBundle;
    const file = bundle.files?.find((entry) => entry.path === "auth.json");
    if (!file) return undefined;
    const auth = JSON.parse(Buffer.from(file.content, "base64").toString()) as {
      last_refresh?: unknown;
    };
    const renewedAt =
      typeof auth.last_refresh === "string"
        ? Date.parse(auth.last_refresh)
        : NaN;
    return renewedAt > 0 ? renewedAt : undefined;
  } catch {
    return undefined;
  }
}

export function codexAccountSubject(serialized: string): string | undefined {
  try {
    const bundle = JSON.parse(serialized) as NativeHomeBundle;
    const file = bundle.files?.find((entry) => entry.path === "auth.json");
    if (!file) return undefined;
    const auth = JSON.parse(Buffer.from(file.content, "base64").toString());
    const idToken = auth.tokens?.id_token;
    if (typeof idToken !== "string") return undefined;
    const claims = JSON.parse(
      Buffer.from(idToken.split(".")[1], "base64url").toString(),
    );
    return typeof claims.sub === "string" ? claims.sub : undefined;
  } catch {
    return undefined;
  }
}
