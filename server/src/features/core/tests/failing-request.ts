/** A real `fetch` that answers matching requests with a server error. */
export function failRequests(
  matches: (request: { url: string; method: string }) => boolean,
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    return matches(request)
      ? Response.json({ message: "The database is down" }, { status: 500 })
      : fetch(request);
  };
}
