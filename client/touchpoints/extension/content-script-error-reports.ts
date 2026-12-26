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
function serializeErrorEvent(event: ErrorEvent): unknown {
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

/** Reports the errors that nothing on the page caught. Returns the stop. */
export function followPageErrors(
  report: (params: {
    context: string;
    errorClass: "green";
    error: unknown;
  }) => void,
): () => void {
  const handleError = (event: ErrorEvent) =>
    report({
      context: "cs-global-error",
      errorClass: "green",
      error: serializeErrorEvent(event),
    });
  const handleUnhandledRejection = (event: PromiseRejectionEvent) =>
    report({
      context: "cs-global-unhandled-rejection",
      errorClass: "green",
      error: event.reason,
    });
  window.addEventListener("error", handleError);
  window.addEventListener("unhandledrejection", handleUnhandledRejection);
  return () => {
    window.removeEventListener("error", handleError);
    window.removeEventListener("unhandledrejection", handleUnhandledRejection);
  };
}
