import { randomUUID } from "node:crypto";
import type { AiRuntimeConnection } from "../../core/types";
import type {
  AiRuntimeConnectionCredential,
  UpdateSubscriptionAuthWorkParams,
} from "../../provider-state/types";

export const USER_ID = randomUUID();
export const CONNECTION_ID = randomUUID();
export const OWNER = { userId: USER_ID, connectionId: CONNECTION_ID };
export const HOUR = 60 * 60_000;

export function claudeCredential(
  refreshToken: string,
  expiresAt: number,
): string {
  return JSON.stringify({
    version: 1,
    files: [
      {
        path: ".credentials.json",
        content: Buffer.from(claudeFile(refreshToken, expiresAt)).toString(
          "base64",
        ),
      },
    ],
  });
}

export function claudeFile(refreshToken: string, expiresAt: number): string {
  return JSON.stringify({
    claudeAiOauth: { accessToken: "access", refreshToken, expiresAt },
  });
}

/** One connection row with the version check of the database function. */
export class ConnectionRow {
  stored: AiRuntimeConnectionCredential;
  readonly writes: UpdateSubscriptionAuthWorkParams[] = [];
  /** All write calls, also those that the version check refused. */
  attempts = 0;
  /** Another runtime holds the claim for this many claim attempts. */
  heldClaims = 0;
  released: string[] = [];
  claimTokens: string[] = [];
  /** Runs before a write, as a concurrent change of the same row. */
  beforeWrite?: () => void;

  constructor(params: {
    credential: string;
    connection?: Partial<AiRuntimeConnection>;
    credentialPersistedAt?: string;
    credentialWorkId?: string;
  }) {
    this.stored = {
      connection: {
        id: CONNECTION_ID,
        userId: USER_ID,
        provider: "claude",
        authMode: "subscription",
        status: "connected",
        ...params.connection,
      } as AiRuntimeConnection,
      credential: params.credential,
      credentialIv: "iv",
      credentialVersion: 1,
      credentialPersistedAt: params.credentialPersistedAt,
      credentialWorkId: params.credentialWorkId,
    };
  }

  replace(credential: string): void {
    this.stored = {
      ...this.stored,
      credential,
      credentialVersion: this.stored.credentialVersion + 1,
    };
  }

  getConnectionCredential = async () => this.stored;

  claimSubscriptionRefresh = async (params: { claimToken: string }) => {
    this.claimTokens.push(params.claimToken);
    const claimed = this.heldClaims === 0;
    if (!claimed) this.heldClaims -= 1;
    return {
      claimed,
      credentialVersion: this.stored.credentialVersion,
      claimExpiresAt: "",
    };
  };

  releaseSubscriptionRefresh = async (params: { claimToken: string }) => {
    this.released.push(params.claimToken);
  };

  updateSubscriptionAuthWork = async (
    params: UpdateSubscriptionAuthWorkParams,
  ): Promise<number> => {
    this.attempts += 1;
    this.beforeWrite?.();
    this.beforeWrite = undefined;
    if (params.expectedVersion !== this.stored.credentialVersion) return -1;
    this.writes.push(params);
    if (params.action === "commit") {
      this.replace(params.credential!);
      this.stored = { ...this.stored, credentialWorkId: undefined };
    }
    return this.stored.credentialVersion;
  };
}
