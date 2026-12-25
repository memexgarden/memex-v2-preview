import worker from "memex-edge-router/worker";

/** The viewer proxy refuses loopback addresses, so a test page has a public one. */
const network = globalThis.fetch;

export default {
  fetch(
    request: Request,
    env: Parameters<typeof worker.fetch>[1] & { TEST_PAGE_SERVER: string },
    context: Parameters<typeof worker.fetch>[2],
  ) {
    globalThis.fetch = (_url, init) => network(env.TEST_PAGE_SERVER, init);
    return worker.fetch(request, env, context);
  },
};
