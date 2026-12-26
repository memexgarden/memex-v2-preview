export class ModelCatalogWorkerError extends Error {
  constructor(
    message: string,
    readonly isTransient: boolean,
  ) {
    super(message);
    this.name = "ModelCatalogWorkerError";
  }
}

export function readErrorMessage(body: string, status: number): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      parsed &&
      typeof parsed === "object" &&
      "error" in parsed &&
      typeof parsed.error === "string"
    )
      return parsed.error;
  } catch {
    // A proxy can answer with a page instead of JSON.
  }
  return `status ${status}`;
}
