// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  CAPTURED_CEREMONY_ID,
  LOCAL_PROVIDER_RUNTIME_URL,
  makeJsonResponse,
  sampleCeremony,
  sampleConnection,
  setupLazyRpcHarness,
} from "@/features/ai-runtime/logic/test-provider-runtime-rpc-harness";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import {
  ProviderConnectionGateLogic,
  type ProviderConnectionGateLogicIdentityDependencies,
} from "./provider-connection-gate-logic";

const SUBSCRIPTIONS_URL = `${LOCAL_PROVIDER_RUNTIME_URL}/connections/subscription`;
const START_URL = `${SUBSCRIPTIONS_URL}/start`;
const UPDATES_URL = `${SUBSCRIPTIONS_URL}/${CAPTURED_CEREMONY_ID}`;

/** The gate with the real background module. Only the server is replaced. */
async function setup() {
  const { rpcClient, calls } = setupLazyRpcHarness();
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reportedContexts: (string | undefined)[] = [];
  events.listen((event) => {
    if (event.type === "captureError")
      reportedContexts.push(event.options?.context);
  });
  const onConnected = vi.fn(async () => {});
  const bgModules: Partial<
    ProviderConnectionGateLogicIdentityDependencies["bgModules"]
  > = { aiExecutions: rpcClient.aiExecutions, errorHandling: { events } };
  const logic = new ProviderConnectionGateLogic({
    bgModules:
      bgModules as ProviderConnectionGateLogicIdentityDependencies["bgModules"],
    globalLogic: { state: { user: null } },
    services: {} as ProviderConnectionGateLogicIdentityDependencies["services"],
    initialInputs: { onConnected },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());

  const requests = (method: string, url: string) =>
    calls.filter((call) => call.method === method && call.url === url);
  const waitForRequests = (method: string, url: string, count: number) =>
    vi.waitFor(() => {
      const found = requests(method, url);
      expect(found).toHaveLength(count);
      return found;
    });
  const startSignIn = async (attempt: number) => {
    logic.chooseSubscription("claude");
    const starts = await waitForRequests("POST", START_URL, attempt);
    starts[attempt - 1].resolve(
      makeJsonResponse({ ceremony: sampleCeremony() }),
    );
    const updates = await waitForRequests("GET", UPDATES_URL, attempt);
    return updates[attempt - 1];
  };
  const closeGate = async (attempt: number) => {
    const closing = logic.cleanup();
    const cancellations = await waitForRequests(
      "POST",
      `${UPDATES_URL}/cancel`,
      attempt,
    );
    cancellations[attempt - 1].resolve(makeJsonResponse({}));
    await closing;
  };
  return {
    logic,
    onConnected,
    reportedContexts,
    requests,
    waitForRequests,
    startSignIn,
    closeGate,
  };
}

describe("ProviderConnectionGateLogic requests when the gate closes", () => {
  it("closes the update stream of the first sign-in when the gate closes and a second one starts", async () => {
    const { logic, startSignIn, closeGate } = await setup();
    const first = await startSignIn(1);
    await closeGate(1);
    await logic.initialize();
    const second = await startSignIn(2);

    expect([first.signal?.aborted, second.signal?.aborted]).toEqual([
      true,
      false,
    ]);
    await closeGate(2);
  });

  it("closes the update stream when another attempt replaces the sign-in", async () => {
    const { logic, startSignIn } = await setup();
    const updates = await startSignIn(1);
    logic.chooseApiKey("claude");

    expect(updates.signal?.aborted).toBe(true);
  });

  it("cancels a sign-in once when the gate opens again during its cancellation", async () => {
    const gate = await setup();
    const { logic, reportedContexts, requests, waitForRequests } = gate;
    const cancelUrl = `${UPDATES_URL}/cancel`;
    await gate.startSignIn(1);
    logic.resetConnection();
    const [cancellation] = await waitForRequests("POST", cancelUrl, 1);
    await logic.cleanup();
    await logic.initialize();
    logic.resetConnection();
    cancellation.resolve(makeJsonResponse({ error: "Cancel refused" }, 400));
    await vi.waitFor(() => expect(reportedContexts).not.toEqual([]));

    expect(requests("POST", cancelUrl)).toHaveLength(1);
    expect(reportedContexts).toEqual([
      "provider-connection-gate:cancel-subscription",
    ]);
    // The next close tries the failed cancellation again.
    await gate.closeGate(2);
  });

  it("reports no error of an update stream that the close ended", async () => {
    const { reportedContexts, startSignIn, closeGate } = await setup();
    await startSignIn(1);
    await closeGate(1);

    expect(reportedContexts).toEqual([]);
  });

  it("reports a failed key save once after the gate closed", async () => {
    const { logic, onConnected, reportedContexts, requests, waitForRequests } =
      await setup();
    const keysUrl = `${LOCAL_PROVIDER_RUNTIME_URL}/connections/api-key`;
    logic.setApiKeyDraft("claude", "key-1");
    const connecting = logic.connectApiKey("claude");
    const [save] = await waitForRequests("POST", keysUrl, 1);
    await logic.cleanup();
    save.resolve(makeJsonResponse({ error: "The key is not valid" }, 400));
    await connecting;

    expect(requests("POST", keysUrl)).toHaveLength(1);
    expect(onConnected).not.toHaveBeenCalled();
    expect(reportedContexts).toEqual([
      "provider-connection-gate:connect-api-key",
    ]);
  });

  it("keeps the key for a retry until the settings show the new connection", async () => {
    const { logic, onConnected, reportedContexts, waitForRequests } =
      await setup();
    const keysUrl = `${LOCAL_PROVIDER_RUNTIME_URL}/connections/api-key`;
    const connect = async (attempt: number) => {
      const connecting = logic.connectApiKey("claude");
      const saves = await waitForRequests("POST", keysUrl, attempt);
      saves[attempt - 1].resolve(
        makeJsonResponse({ connection: sampleConnection() }),
      );
      await connecting;
    };
    onConnected.mockRejectedValueOnce(new Error("offline"));
    logic.setApiKeyDraft("claude", "key-1");
    await connect(1);

    expect(logic.state).toMatchObject({
      connectionState: "error",
      apiKeyDrafts: { claude: "key-1" },
    });
    expect(logic.state.error).not.toBeNull();
    expect(reportedContexts).toEqual([
      "provider-connection-gate:connect-api-key",
    ]);

    await connect(2);
    expect(logic.state).toMatchObject({
      connectionState: "success",
      apiKeyDrafts: { claude: "" },
      error: null,
    });
  });

  it("reports a failed sign-in start once after the gate closed", async () => {
    const { logic, reportedContexts, waitForRequests } = await setup();
    logic.chooseSubscription("claude");
    const [start] = await waitForRequests("POST", START_URL, 1);
    await logic.cleanup();
    start.resolve(makeJsonResponse({ error: "Provider down" }, 400));

    await vi.waitFor(() =>
      expect(reportedContexts).toEqual([
        "provider-connection-gate:connect-subscription",
      ]),
    );
  });
});
