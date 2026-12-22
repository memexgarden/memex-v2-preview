import { randomUUID } from "node:crypto";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionRequest,
  AiExecutionSessionBinding,
  AiExecutionStatus,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeJsonObject,
  AiRuntimeProvider,
} from "../../core/types";
import type {
  AiRuntimeEncryptedConnectionCredential,
  AiRuntimeTaskPreference,
} from "../types";

/** The connection columns that hold no credential. */
export const CONNECTION_METADATA =
  "id, user_id, provider, auth_mode, display_name, provider_account_id, status, capabilities, created_at, updated_at, validated_at, last_error, runtime_metadata";

export type DatabaseRow = Record<string, unknown>;

export function requiredData<T>(
  data: T | null,
  error: { message: string } | null,
): T {
  if (error) throw new Error(error.message);
  if (data == null) throw new Error("Database operation returned no data");
  return data;
}

export function timestamp(value: unknown): string {
  return typeof value === "string" ? value : new Date().toISOString();
}

export function getRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function mapEncryptedConnectionCredential(
  row: DatabaseRow,
): AiRuntimeEncryptedConnectionCredential {
  const metadata = row.runtime_metadata as AiRuntimeJsonObject | null;
  const work = metadata?.subscriptionAuthWork;
  return {
    connection: mapConnection(row),
    encryptedCredential: {
      ciphertext: String(row.credential_ciphertext),
      iv: String(row.credential_iv),
    },
    credentialVersion: Number(metadata?.credentialVersion ?? 0),
    credentialWorkId:
      work && typeof work === "object" && !Array.isArray(work)
        ? typeof work.id === "string"
          ? work.id
          : undefined
        : undefined,
    credentialPersistedAt:
      typeof metadata?.credentialPersistedAt === "string"
        ? metadata.credentialPersistedAt
        : undefined,
  };
}

export function mapConnection(row: DatabaseRow): AiRuntimeConnection {
  const capabilities = row.capabilities as AiRuntimeCapabilitySnapshot;
  const runtimeMetadata = row.runtime_metadata as AiRuntimeJsonObject | null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    provider: row.provider as AiRuntimeProvider,
    authMode: row.auth_mode as AiRuntimeConnection["authMode"],
    status: row.status as AiRuntimeConnection["status"],
    account: {
      providerAccountId:
        typeof row.provider_account_id === "string"
          ? row.provider_account_id
          : undefined,
      displayName:
        typeof row.display_name === "string" ? row.display_name : undefined,
    },
    credential: {
      id: String(row.id),
      encryptedSecretId: String(row.id),
      version: 1,
    },
    capabilities,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
    validatedAt:
      typeof row.validated_at === "string" ? row.validated_at : undefined,
    error:
      typeof row.last_error === "object" && row.last_error
        ? JSON.stringify(row.last_error)
        : undefined,
    // Never expose credential leases or auth work stored alongside the public catalog.
    metadata: runtimeMetadata?.modelCatalog
      ? { modelCatalog: runtimeMetadata.modelCatalog }
      : undefined,
  };
}

export function mapTaskPreference(data: DatabaseRow): AiRuntimeTaskPreference {
  return {
    taskKind: data.task_kind as AiExecutionRequest["taskKind"],
    connectionId:
      typeof data.connection_id === "string" ? data.connection_id : null,
    modelId:
      typeof data.model_id === "string" && data.model_id.trim()
        ? data.model_id
        : null,
    betaEnabled: data.beta_enabled === true,
    updatedAt: timestamp(data.updated_at),
  };
}

export function mapSession(
  row: DatabaseRow,
  connection: AiRuntimeConnection,
): AiExecutionSessionBinding {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    connectionId: String(row.connection_id),
    memexThreadId:
      typeof row.memex_thread_id === "string" ? row.memex_thread_id : undefined,
    taskKey: String(row.task_kind),
    provider: connection.provider ?? connection.capabilities.provider,
    providerAccountId: connection.account?.providerAccountId,
    nativeSessionId:
      typeof row.provider_session_id === "string"
        ? row.provider_session_id
        : undefined,
    stateMode: row.state_mode as AiExecutionSessionBinding["stateMode"],
    stateGeneration: Number(row.state_generation ?? 0),
    workspaceId:
      typeof row.workspace_id === "string" ? row.workspace_id : undefined,
    conversationRevision: Number(row.conversation_revision ?? 0),
    stateBundleId:
      typeof row.state_bundle_path === "string"
        ? row.state_bundle_path
        : undefined,
    stateBundleChecksum:
      typeof row.state_bundle_checksum === "string"
        ? row.state_bundle_checksum
        : undefined,
    runtimeVersion: String(row.runtime_version),
    adapterVersion: String(row.adapter_version),
    capabilities:
      (row.capability_snapshot as AiRuntimeCapabilitySnapshot) ??
      connection.capabilities,
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

export function mapExecution(
  row: DatabaseRow,
  capabilities: AiRuntimeCapabilitySnapshot,
): AiExecution {
  const request = row.input as AiExecutionRequest;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    connectionId: String(row.connection_id),
    sessionBindingId:
      typeof row.session_id === "string" ? row.session_id : undefined,
    provider: capabilities.provider,
    taskKind: row.task_kind as AiExecution["taskKind"],
    status: row.status as AiExecutionStatus,
    request,
    capabilities,
    lastEventSequence: 0,
    result: row.result as AiExecution["result"],
    error: row.error as AiExecution["error"],
    createdAt: timestamp(row.created_at),
    startedAt: typeof row.started_at === "string" ? row.started_at : undefined,
    finishedAt:
      typeof row.completed_at === "string" ? row.completed_at : undefined,
    updatedAt: timestamp(row.updated_at),
  };
}

export function mapEvent(row: DatabaseRow): AiExecutionEvent {
  return {
    version: 1,
    id: String(row.id ?? randomUUID()),
    executionId: String(row.execution_id),
    sequence: Number(row.sequence),
    occurredAt: timestamp(row.created_at),
    provider: row.provider as AiExecutionEvent["provider"],
    type: String(row.event_type),
    ...(row.payload as object),
  } as AiExecutionEvent;
}
