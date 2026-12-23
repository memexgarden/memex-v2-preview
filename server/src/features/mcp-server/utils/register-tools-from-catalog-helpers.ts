import { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from "@app/common/features/ai-runtime/types";

/** Adds a sibling notice so IDs, URLs and the output contract stay untouched. */
export function labelUntrustedContent<T extends object>(payload: T) {
  return {
    untrustedContentNotice: AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION,
    ...payload,
  };
}

/** Whether the caller can correct the failure. An invoked function reports its status on the response. */
export function isInputErrorStatus(error: unknown): boolean {
  if (error == null || typeof error !== "object") return false;
  const { httpStatus, context } = error as {
    httpStatus?: unknown;
    context?: unknown;
  };
  const status = context instanceof Response ? context.status : httpStatus;
  return status === 400 || status === 422;
}
