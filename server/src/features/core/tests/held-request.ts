type SentRequest = { url: string; method: string; body: string };

/** A real `fetch` that keeps matching requests waiting until `release`. */
export function holdRequests(matches: (request: SentRequest) => boolean) {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const heldFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { url, method } = request;
    if (matches({ url, method, body: await request.clone().text() })) {
      reached.resolve();
      await released.promise;
    }
    return fetch(request);
  };
  return {
    fetch: heldFetch,
    reached: reached.promise,
    release: () => released.resolve(),
  };
}
