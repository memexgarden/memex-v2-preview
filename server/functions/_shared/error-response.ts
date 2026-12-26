import { getCurrentFunction } from "~/features/core/utils/current-function.ts";

export function createErrorResponse(
  error: unknown,
  corsHeaders: Record<string, string>,
): Response {
  let message: string;
  let errorCode: string | undefined;
  let provider: string | undefined;
  let httpStatus: number | undefined;
  if (error instanceof Error) {
    message = error.message;
    const typedError = error as Error & {
      errorCode?: unknown;
      provider?: unknown;
      httpStatus?: unknown;
    };
    if (typeof typedError.errorCode === "string") {
      errorCode = typedError.errorCode;
    }
    if (typeof typedError.provider === "string") {
      provider = typedError.provider;
    }
    if (
      typeof typedError.httpStatus === "number" &&
      Number.isInteger(typedError.httpStatus) &&
      typedError.httpStatus >= 400 &&
      typedError.httpStatus <= 599
    ) {
      httpStatus = typedError.httpStatus;
    }
  } else if (error && typeof error === "object") {
    const errObj = error as Record<string, unknown>;
    if (typeof errObj.errorCode === "string") {
      errorCode = errObj.errorCode;
    }
    if (typeof errObj.provider === "string") {
      provider = errObj.provider;
    }
    if (
      typeof errObj.httpStatus === "number" &&
      Number.isInteger(errObj.httpStatus) &&
      errObj.httpStatus >= 400 &&
      errObj.httpStatus <= 599
    ) {
      httpStatus = errObj.httpStatus;
    }
    message = errObj.message
      ? String(errObj.message)
      : errObj.details
        ? String(errObj.details)
        : errObj.code
          ? `Error code: ${errObj.code}`
          : Object.keys(errObj).length > 0
            ? JSON.stringify(errObj, Object.getOwnPropertyNames(errObj))
            : "Unknown error object";
  } else {
    message = String(error);
  }
  const status = httpStatus ?? 500;
  const publicMessage =
    status === 503
      ? "Service Unavailable"
      : status >= 500
        ? "Internal server error"
        : message;
  if (status >= 500) {
    // The stack names a shared chunk, not the function.
    const name = getCurrentFunction();
    console.error(
      name ? `Function ${name} error:` : "Function error:",
      message,
      error,
    );
  }
  return new Response(
    JSON.stringify({
      error: publicMessage,
      message: publicMessage,
      ...(errorCode ? { errorCode } : {}),
      ...(provider ? { provider } : {}),
    }),
    {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    },
  );
}
