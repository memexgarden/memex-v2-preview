export class AiRuntimeConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiRuntimeConfigurationError";
  }
}
