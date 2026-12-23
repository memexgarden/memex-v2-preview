export const suppressUnhandledRejection = <T>(
  promise: Promise<T>,
): Promise<T> => {
  promise.catch(() => undefined);
  return promise;
};

export type TrackedPromise<T> = {
  promise: Promise<T>;
  getSettled: () => { settled: true; value: T } | { settled: false };
};

export const trackPromiseSettlement = <T>(
  promise: Promise<T>,
): TrackedPromise<T> => {
  let state: { settled: true; value: T } | { settled: false } = {
    settled: false,
  };
  const tracked = promise.then((value) => {
    state = { settled: true, value };
    return value;
  });
  suppressUnhandledRejection(tracked);
  return {
    promise: tracked,
    getSettled: () => state,
  };
};
