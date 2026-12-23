import { diagnosticText } from "../errors/diagnostics.js";

interface RpcErrorDetails {
  message: string;
  errorCode?: string;
  name?: "AbortError" | "TimeoutError" | "ValidationError" | "Defect";
}

export interface RpcErrorResponse {
  error?: string | RpcErrorDetails;
}

function rpcErrorName(error: object): RpcErrorDetails["name"] {
  const name = "name" in error ? error.name : undefined;
  if (name === "AbortError" || name === "Defect") return name;
  if (
    name === "TimeoutError" ||
    name === "AuthOperationTimeoutError" ||
    ("code" in error && error.code === "ETIMEDOUT")
  ) {
    return "TimeoutError";
  }
  if (
    name === "ValidationError" ||
    ("issues" in error && Array.isArray(error.issues))
  ) {
    return "ValidationError";
  }
  return undefined;
}

function rpcMessage(message: unknown, name?: RpcErrorDetails["name"]): string {
  if (name === "Defect") return "An unexpected error occurred";
  // A validation library can put its entire issues array in Error.message.
  if (
    typeof message !== "string" ||
    /^\s*(?:\{|\[\s*[{"])/.test(message) ||
    /\n\s*at\s/.test(message)
  ) {
    return name ?? "Unknown RPC error";
  }
  return diagnosticText(message);
}

export function serializeRpcError(error: unknown): RpcErrorResponse {
  if (typeof error !== "object" || error === null) {
    return { error: { message: rpcMessage(error) } };
  }
  const name = rpcErrorName(error);
  const details: RpcErrorDetails = {
    message: rpcMessage("message" in error ? error.message : undefined, name),
  };
  if (name) details.name = name;
  const code = "errorCode" in error ? error.errorCode : undefined;
  if (
    typeof code === "string" &&
    /^[\w./-]+$/.test(code) &&
    diagnosticText(code) === code
  ) {
    details.errorCode = code;
  }
  return { error: details };
}

export function deserializeRpcError(error: RpcErrorResponse["error"]): Error {
  if (typeof error === "string") {
    return new Error(error);
  }
  if (error == null) {
    return new Error("Unknown RPC error");
  }

  const normalizedError: Error & { errorCode?: string } = new Error(
    error.message,
  );
  const name = rpcErrorName(error);
  if (name) normalizedError.name = name;
  if (typeof error.errorCode === "string") {
    normalizedError.errorCode = error.errorCode;
  }
  return normalizedError;
}
