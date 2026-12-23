// iOS 16.4 has AbortController but lacks AbortSignal.any.
export function forwardAbort(owner: AbortSignal, request: AbortController) {
  const abort = () => request.abort(owner.reason);
  if (owner.aborted) {
    abort();
  } else {
    owner.addEventListener("abort", abort, { once: true });
  }
  return () => owner.removeEventListener("abort", abort);
}
