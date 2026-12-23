export class ModelCatalogPendingError extends Error {
  constructor(lastError?: string) {
    super(
      lastError
        ? `The model catalog could not be refreshed: ${lastError}`
        : "The model catalog is refreshing. Please retry shortly.",
    );
  }
}
