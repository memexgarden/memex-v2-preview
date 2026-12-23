import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ConnectInstanceApprovalBackgroundLogic } from "../logic/connect-instance-approval-background-logic";
import { AuthStorage } from "../storage/auth-storage";
import { ConnectInstanceConsentLogic } from "./connect-instance-consent-logic";

const REQUEST = {
  instanceId: "instance-1",
  tokenDigest: "digest-1",
  instanceOrigin: "https://memex.example.com",
};

/** The consent page of a signed-in user with the real background modules. Only the cloud service gives test answers. */
async function setupConsentPage({ storageIsFull = false } = {}) {
  const app = await setupSharedReadApp();
  const calls = holdCloudCalls(app.cloud, "connect-self-hosted-instance");
  // The instance that shows this page in a frame.
  const messages: unknown[][] = [];
  Object.defineProperty(window, "parent", {
    value: { postMessage: (...message: unknown[]) => messages.push(message) },
  });
  const approval = new ConnectInstanceApprovalBackgroundLogic({
    storage: new AuthStorage({
      sessionStorage: null,
      localStorage: {
        getItem: (key) => localStorage.getItem(key),
        removeItem: (key) => localStorage.removeItem(key),
        setItem: (key, value) => {
          if (storageIsFull) throw new Error("storage full");
          localStorage.setItem(key, value);
        },
      },
    }),
  });
  const { logic } = await setupLogicTest(
    {},
    () =>
      new ConnectInstanceConsentLogic({
        entitlements: app.bgModules.entitlements,
        errorHandling: app.bgModules.errorHandling,
        connectInstanceApproval: approval,
        initialInputs: { request: REQUEST },
      }),
  );
  return { ...app, logic, calls, approval, messages };
}

it("connects the instance, stores the approval and tells the instance", async () => {
  const { logic, calls, approval, messages } = await setupConsentPage();
  const connecting = logic.connect();
  const call = await calls.next();
  call.reply.resolve({ balanceMicros: 7 });
  await connecting;

  expect(call.input).toEqual({
    instanceId: REQUEST.instanceId,
    tokenDigest: REQUEST.tokenDigest,
  });
  expect(logic.state).toMatchObject({
    connectState: "success",
    balanceMicros: 7,
  });
  expect(approval.isApproved(REQUEST)).toBe(true);
  expect(messages).toEqual([
    [{ type: "memex-services:connected" }, REQUEST.instanceOrigin],
  ]);
});

it("finishes a connection after the page closes and approves nothing", async () => {
  const { logic, calls, approval, messages, capturedErrors } =
    await setupConsentPage();
  const connecting = logic.connect();
  const call = await calls.next();
  await logic.cleanup();
  call.reply.resolve({ balanceMicros: 7 });
  await connecting;

  expect(calls.calls).toHaveLength(1);
  expect(approval.isApproved(REQUEST)).toBe(false);
  expect(messages).toEqual([]);
  expect(capturedErrors).toEqual([]);
});

it("reports a failed connection once after the page closes", async () => {
  const { logic, calls, capturedErrors } = await setupConsentPage();
  const connecting = logic.connect();
  const call = await calls.next();
  await logic.cleanup();
  call.reply.reject(new Error("offline"));
  await connecting;

  await expect.poll(() => capturedErrors).toHaveLength(1);
});

it("shows and reports an approval that the browser cannot store", async () => {
  const { logic, calls, messages, capturedErrors } = await setupConsentPage({
    storageIsFull: true,
  });
  const connecting = logic.connect();
  (await calls.next()).reply.resolve({ balanceMicros: 7 });
  await connecting;

  expect(logic.state).toMatchObject({
    connectState: "error",
    connectError: "storage full",
  });
  expect(messages).toEqual([]);
  await expect.poll(() => capturedErrors).toHaveLength(1);
});
