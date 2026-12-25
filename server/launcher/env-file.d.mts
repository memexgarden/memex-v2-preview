export function replaceFile(filePath: string, content: string): Promise<void>;

export function waitForEnvFile(options: {
  filePath: string;
  log: (message: string) => void;
  signal?: AbortSignal;
}): Promise<() => Promise<void>>;

export function replaceEnvFile(
  filePath: string,
  content: string,
): Promise<void>;
