import { mapDeterministicContentUuid } from "@app/common/features/core/utils/deterministic-content-uuid";

export async function mapContentSearchChunkIdDeterministic(params: {
  contentEntityId: string;
  strategyKey: string;
  strategyVersion: number;
  chunkKind: string;
  ordinal: number;
}): Promise<string> {
  const contentEntityId = params.contentEntityId?.trim();
  if (!contentEntityId) {
    throw new Error(
      "contentEntityId is required for deterministic search chunk ID mapping",
    );
  }

  const strategyKey = params.strategyKey?.trim();
  if (!strategyKey) {
    throw new Error(
      "strategyKey is required for deterministic search chunk ID mapping",
    );
  }

  if (!Number.isInteger(params.strategyVersion) || params.strategyVersion < 1) {
    throw new Error(
      "strategyVersion must be a positive integer for deterministic search chunk ID mapping",
    );
  }

  const chunkKind = params.chunkKind?.trim();
  if (!chunkKind) {
    throw new Error(
      "chunkKind is required for deterministic search chunk ID mapping",
    );
  }

  if (!Number.isInteger(params.ordinal) || params.ordinal < 0) {
    throw new Error(
      "ordinal must be a non-negative integer for deterministic search chunk ID mapping",
    );
  }

  return mapDeterministicContentUuid(
    [
      "content-search-chunk",
      contentEntityId,
      strategyKey,
      params.strategyVersion,
      chunkKind,
      params.ordinal,
    ].join(":"),
  );
}

export async function mapChatThreadMessageSearchChunkIdDeterministic(params: {
  contentEntityId: string;
  strategyKey: string;
  strategyVersion: number;
  messageSequence: number | string;
  partIndex: number;
}): Promise<string> {
  const contentEntityId = params.contentEntityId?.trim();
  if (!contentEntityId) {
    throw new Error(
      "contentEntityId is required for deterministic chat message search chunk ID mapping",
    );
  }

  const strategyKey = params.strategyKey?.trim();
  if (!strategyKey) {
    throw new Error(
      "strategyKey is required for deterministic chat message search chunk ID mapping",
    );
  }

  if (!Number.isInteger(params.strategyVersion) || params.strategyVersion < 1) {
    throw new Error(
      "strategyVersion must be a positive integer for deterministic chat message search chunk ID mapping",
    );
  }

  const normalizedSequence = String(params.messageSequence).trim();
  if (!/^\d+$/.test(normalizedSequence)) {
    throw new Error(
      "messageSequence must be a non-negative integer for deterministic chat message search chunk ID mapping",
    );
  }

  if (!Number.isInteger(params.partIndex) || params.partIndex < 0) {
    throw new Error(
      "partIndex must be a non-negative integer for deterministic chat message search chunk ID mapping",
    );
  }

  return mapDeterministicContentUuid(
    [
      "content-search-chunk",
      contentEntityId,
      strategyKey,
      params.strategyVersion,
      "chat_message",
      normalizedSequence,
      params.partIndex,
    ].join(":"),
  );
}
