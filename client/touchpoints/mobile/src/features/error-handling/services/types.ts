import type { UserDoc } from "@app/common/features/users/types";

export type SentryOperation =
  | {
      type: "error";
      error: unknown;
      context?: string;
      errorClass: string;
    }
  | { type: "message"; message: string; context?: string };

export interface SentryErrorReportServiceInterface {
  isEnabled(): boolean;
  sendOperation(operation: SentryOperation, user: UserDoc | null): void;
}
