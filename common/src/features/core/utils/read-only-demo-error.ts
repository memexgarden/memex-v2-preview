import {
  READ_ONLY_DEMO_ACCOUNT_ERROR_CODE,
  READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE,
  ReadOnlyDemoAccountError,
  isDemoUserId,
} from "@app/common/features/demo-mode/types";

export function assertUserCanWrite(userId: string | null | undefined): void {
  if (isDemoUserId(userId)) {
    throw new ReadOnlyDemoAccountError();
  }
}

export function isReadOnlyDemoAccountError(error: unknown): boolean {
  const visited = new Set<unknown>();

  const matches = (value: unknown): boolean => {
    if (value == null || visited.has(value)) {
      return false;
    }
    if (typeof value === "string") {
      return (
        value === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
        value.includes(READ_ONLY_DEMO_ACCOUNT_ERROR_MESSAGE)
      );
    }
    if (typeof value !== "object") {
      return false;
    }

    visited.add(value);
    const candidate = value as Record<string, unknown>;
    if (
      candidate.errorCode === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
      candidate.code === READ_ONLY_DEMO_ACCOUNT_ERROR_CODE ||
      matches(candidate.message) ||
      matches(candidate.error) ||
      matches(candidate.details) ||
      matches(candidate.cause)
    ) {
      return true;
    }

    return false;
  };

  return matches(error);
}
