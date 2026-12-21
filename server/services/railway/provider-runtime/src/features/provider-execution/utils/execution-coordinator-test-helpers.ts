import type {
  AiExecutionEvent,
  AiExecutionEventPayload,
} from "../../core/types";

export type Frame = Record<string, unknown>;
export type LiveEvent = AiExecutionEvent;
export function payloadOf(event: LiveEvent): AiExecutionEventPayload {
  const {
    version: _version,
    id: _id,
    executionId: _executionId,
    sequence: _sequence,
    occurredAt: _occurredAt,
    provider: _provider,
    ...payload
  } = event;
  return payload as AiExecutionEventPayload;
}
export const directories: string[] = [];
