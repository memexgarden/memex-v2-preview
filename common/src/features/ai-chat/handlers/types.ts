import type { CommonJson } from "@app/common/features/core/database/database-client-types";

export interface SaveChatThreadInput {
  threadId: string;
  /** The chat without its messages. */
  metadata: CommonJson;
  /** The save fails when the stored chat has another revision. */
  expectedRevision: number;
  createdAt: string;
  idempotencyKey: string;
  messages: CommonJson[];
}

export interface SaveChatThreadOutput {
  success: true;
}

export interface IndexChatThreadInput {
  threadId: string;
}

export interface IndexChatThreadOutput {
  accepted: true;
}
