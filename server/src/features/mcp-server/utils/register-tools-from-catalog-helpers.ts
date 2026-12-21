import { AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION } from "@app/common/features/ai-runtime/citations";

/** Adds a sibling notice so IDs, URLs and the output contract stay untouched. */
export function labelUntrustedContent<T extends object>(payload: T) {
  return {
    untrustedContentNotice: AI_RUNTIME_UNTRUSTED_SOURCE_INSTRUCTION,
    ...payload,
  };
}
