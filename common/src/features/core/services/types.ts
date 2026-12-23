export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export interface LogEntry {
  level: LogLevel;
  message: string;
  fields?: LogFields | undefined;
}

/**
 * Core Service for diagnostic output. A caller describes what happened. The
 * implementation decides where the entry goes and in which format.
 */
export interface LoggerServiceInterface {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
}

export interface CryptoServiceInterface {
  randomBytes(length: number): Uint8Array;
  digest(
    algorithm: string,
    data: ArrayBuffer | ArrayBufferView<ArrayBuffer>,
  ): Promise<ArrayBuffer>;
}
