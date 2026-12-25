/**
 * The runtime sets this header on each answer that it writes. A 502, 503 or 504
 * without it comes from a proxy, which does not know whether the runtime did
 * the work.
 */
export const PROVIDER_RUNTIME_ANSWER_HEADER = "x-memex-provider-runtime";

/** The code of a refused cancel command for a run that has already ended. */
export const EXECUTION_ALREADY_TERMINAL_CODE = "execution_already_terminal";
