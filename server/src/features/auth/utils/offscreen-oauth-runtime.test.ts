import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import { buildOffscreenOAuthRuntimeSource } from "./offscreen-oauth-runtime";

const extension = "chrome-extension://jafcdndekgfbdajgmkiogbjackacckdp";
const notChecked = "The sign-in could not be checked. Try again.";

/** Runs the page script as the return of a sign-in that this page started. */
async function returnFromSignIn(answer: RequestListener) {
  const server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => void vi.restoreAllMocks());
  const sent: unknown[] = [];
  const page = {
    location: new URL(
      "https://memex.test/offscreen-oauth?memex_sign_in=started#access_token=access&refresh_token=refresh",
    ),
    history: { replaceState: () => undefined },
    sessionStorage: {
      getItem: () =>
        JSON.stringify({ id: "started", expiresAt: Date.now() + 60_000 }),
      removeItem: () => undefined,
    },
    fetch,
    parent: { postMessage: (message: unknown) => sent.push(message) },
  };
  const source = buildOffscreenOAuthRuntimeSource({
    authOrigin: `http://localhost:${(server.address() as AddressInfo).port}`,
    publishableKey: "publishable",
    provider: "google",
    scopes: "",
    parentOrigins: [extension],
  });
  await new Function("window", `return (async () => {${source}})()`)(page);
  return sent;
}

const failure = (message: string) => [
  { type: "MEMEX_OFFSCREEN_OAUTH_ERROR", error: { message } },
];

test("sends the session that the server accepts", async () => {
  expect(
    await returnFromSignIn((_request, response) => response.end("{}")),
  ).toMatchObject([
    {
      type: "MEMEX_OFFSCREEN_OAUTH_RESULT",
      credential: { accessToken: "access", refreshToken: "refresh" },
    },
  ]);
});

test.each([
  { status: 401, message: "The sign-in session is invalid" },
  { status: 408, message: notChecked },
  { status: 429, message: notChecked },
  { status: 503, message: notChecked },
])("answers $status with: $message", async ({ status, message }) => {
  expect(
    await returnFromSignIn((_request, response) =>
      response.writeHead(status).end("{}"),
    ),
  ).toMatchObject(failure(message));
});

test("reports a server that drops the connection as an outage", async () => {
  expect(
    await returnFromSignIn((request) => request.socket.destroy()),
  ).toMatchObject(failure(notChecked));
});

test("stops waiting after 15 seconds for a server that does not answer", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => timeout(50));
  expect(await returnFromSignIn(() => undefined)).toMatchObject(
    failure(notChecked),
  );
  expect(limit).toHaveBeenCalledWith(15_000);
});
