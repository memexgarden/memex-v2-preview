export type ErrorLevel = "info" | "warning" | "error";
export type ErrorSource = "frontend" | "backend";

export interface ErrorReport {
  level: ErrorLevel;
  key: string;
  title: string;
  message: string;
  source: ErrorSource;
  path?: string | null | undefined;
  details?: Record<string, unknown> | null | undefined;
}
