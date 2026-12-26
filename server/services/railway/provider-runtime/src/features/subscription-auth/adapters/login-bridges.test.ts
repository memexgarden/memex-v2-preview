import { createServer } from "node:http";
import { expect, it } from "vitest";
import { sendRequest } from "../../core/utils/request-test-helpers";
import { createLoginBridges } from "./login-bridges";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";

const loginEnv = {
  origin: "https://runtime.test",
  uiUrl: "https://app.test/login",
  allowedUiUrls: ["https://app.test/login"],
  clientId: "client",
  clientSecret: "test-client-secret-with-32-characters",
};

function bridgesFor(enabled: { chatgpt?: true; claude?: true; grok?: true }) {
  // These requests end before a bridge uses its other dependencies.
  return createLoginBridges({
    accounts: {},
    env: {
      authCallbackUrl: "https://auth.test/callback",
      additionalAuthCallbackUrls: [],
      chatgptLogin: enabled.chatgpt ? loginEnv : null,
      claudeLogin: enabled.claude ? loginEnv : null,
      grokLogin: enabled.grok ? loginEnv : null,
    },
  } as unknown as Parameters<typeof createLoginBridges>[0]);
}

/** The positions of the bridges that answer a path. */
async function answering(
  bridges: ReturnType<typeof createLoginBridges>,
  path: string,
) {
  const answers: number[] = [];
  for (const [index, bridge] of bridges.entries()) {
    let handled = Promise.resolve(false);
    const server = createServer((request, response) => {
      handled = runRuntimeEffect(bridge.handle(request, response));
    });
    sendRequest(server, "GET", path);
    if (await handled) answers.push(index);
  }
  return answers;
}

it("has no login that the installation did not turn on", async () => {
  expect(bridgesFor({})).toEqual([]);
  const bridges = bridgesFor({ claude: true });
  expect(bridges).toHaveLength(1);
  expect(await answering(bridges, "/identity/claude/unknown")).toEqual([0]);
  expect(await answering(bridges, "/identity/grok/unknown")).toEqual([]);
});

it("lets each login answer only its own requests", async () => {
  const bridges = bridgesFor({ chatgpt: true, claude: true, grok: true });
  expect(await answering(bridges, "/identity/chatgpt/unknown")).toEqual([0]);
  expect(await answering(bridges, "/identity/claude/unknown")).toEqual([1]);
  expect(await answering(bridges, "/identity/grok/unknown")).toEqual([2]);
  expect(await answering(bridges, "/connections")).toEqual([]);
});
