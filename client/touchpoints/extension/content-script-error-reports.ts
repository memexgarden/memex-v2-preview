export function formatRpcErrorContext(params: {
  prefix: string;
  moduleName: unknown;
  methodName?: unknown;
  event?: unknown;
}): string {
  const segments = [String(params.prefix), String(params.moduleName)];

  if (params.methodName != null) {
    segments.push(`.${String(params.methodName)}`);
  }
  if (params.event != null) {
    segments.push(`:${String(params.event)}`);
  }

  return segments.join("");
}

/** An `Error` loses its fields in a message to the background, so this copies them. */
export function serializeErrorEvent(event: ErrorEvent): unknown {
  const error = event.error ?? {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
  };

  return error instanceof Error
    ? {
        message: error.message,
        stack: error.stack,
        name: error.name,
      }
    : error;
}
