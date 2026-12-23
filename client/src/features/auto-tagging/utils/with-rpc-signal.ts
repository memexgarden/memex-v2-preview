type SignalCallable<T> = T & ((options: { signal: AbortSignal }) => T);

function isSignalCallable<T>(module: T): module is SignalCallable<T> {
  return typeof module === "function";
}

export function withRpcSignal<T>(module: T, signal: AbortSignal): T {
  return isSignalCallable(module) ? module({ signal }) : module;
}
