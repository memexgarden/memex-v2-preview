import type { RuntimeProcessHandle } from "../../provider-execution/utils/process-executor";

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);

export function stripAnsi(value: string): string {
  return value.replace(ANSI_ESCAPE_SEQUENCE, "");
}

export function modelCatalogSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(20_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function withProcessTimeout<T>(
  handle: RuntimeProcessHandle,
  operation: Promise<T>,
): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => {
          handle.cancel();
          reject(new Error("Provider model discovery timed out"));
        }, 20_000);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function stopProcess(handle: RuntimeProcessHandle): Promise<void> {
  handle.cancel();
  await handle.wait().catch(() => undefined);
}
