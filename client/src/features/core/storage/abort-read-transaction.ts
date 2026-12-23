export function abortReadTransaction(
  transaction: EventTarget & Pick<IDBTransaction, "abort">,
  signal?: AbortSignal,
): void {
  if (!signal) return;
  const abort = () => {
    try {
      transaction.abort();
    } catch (error) {
      // IndexedDB can finish the transaction before it sends the complete event.
      if (!(
        error instanceof DOMException && error.name === "InvalidStateError"
      )) {
        throw error;
      }
    }
  };
  const detach = () => signal.removeEventListener("abort", abort);
  transaction.addEventListener("complete", detach, { once: true });
  transaction.addEventListener("abort", detach, { once: true });
  signal.addEventListener("abort", abort, { once: true });
}
