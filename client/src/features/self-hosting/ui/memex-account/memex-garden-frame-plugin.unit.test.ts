// @vitest-environment happy-dom
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { InstanceMemexServices } from "@app/common/features/self-hosting/utils/feature-settings";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { AdminUpdateService } from "../../services/admin-update-service";
import { attempt } from "../../utils/attempt";
import { MemexGardenFramePlugin } from "./memex-garden-frame-plugin";

const account: InstanceMemexServices = { balanceMicros: 5, kind: null };

async function setupTest() {
  const adminUpdate = new AdminUpdateService();
  vi.spyOn(adminUpdate, "requestMemexServices").mockReturnValue(
    Effect.succeed({ connectUrl: "https://memex.garden/connect" }),
  );
  const first = Promise.withResolvers<InstanceMemexServices>();
  const second = Promise.withResolvers<InstanceMemexServices>();
  const confirm = vi
    .spyOn(adminUpdate, "confirmMemexServices")
    .mockReturnValueOnce(attempt(() => first.promise))
    .mockReturnValue(attempt(() => second.promise));
  const events = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const report = vi.fn();
  events.listen(report);
  const frame = new MemexGardenFramePlugin({
    adminUpdate,
    errorHandling: { events },
  });
  await frame.initialize();
  onTestFinished(() => frame.cleanup());
  const session = {
    credentials: () =>
      Effect.succeed({
        publicOrigin: "https://memex.example",
        accessToken: "token",
      }),
    onConnected: vi.fn(),
  };
  const open = () => Effect.runPromise(frame.openEffect(session));
  return {
    frame,
    open,
    first,
    second,
    confirm,
    report,
    onConnected: session.onConnected,
  };
}

it.each(["success", "failure"])(
  "keeps a reopened frame independent of the previous confirmation's %s",
  async (outcome) => {
    const { frame, open, first, second, confirm, report, onConnected } =
      await setupTest();
    await open();
    const leaving = frame.leave();
    expect(confirm).toHaveBeenCalledTimes(1);
    frame.close();
    expect(onConnected).toHaveBeenCalledTimes(1);

    await open();
    const reopened = frame.state.frameUrl;
    expect(reopened).toBeTruthy();
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: new URL(reopened).origin,
        data: { type: "memex-services:connected" },
      }),
    );
    expect(confirm).toHaveBeenCalledTimes(2);
    const failure = new Error("offline");
    if (outcome === "failure") first.reject(failure);
    else first.resolve(account);
    await leaving;

    if (outcome === "failure") {
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ type: "captureError", error: failure }),
      );
    } else {
      expect(report).not.toHaveBeenCalled();
    }
    expect(frame.state.frameUrl).toBe(reopened);
    expect(frame.state.error).toBeNull();
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(frame.state.leaveState).toBe("pristine");

    const finish = frame.leave();
    second.resolve(account);
    await finish;
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(frame.state.frameUrl).toBe("");
    expect(onConnected).toHaveBeenCalledTimes(2);
  },
);

it("lets the new frame leave while the previous confirmation is pending", async () => {
  const { frame, open, first, second, onConnected } = await setupTest();
  await open();
  const leaving = frame.leave();
  frame.close();
  await open();
  const finish = frame.leave();
  second.resolve(account);
  await finish;
  expect(frame.state.frameUrl).toBe("");
  expect(onConnected).toHaveBeenCalledTimes(2);
  first.resolve(account);
  await leaving;
  expect(onConnected).toHaveBeenCalledTimes(2);
});

it("shows the current confirmation failure and retries it", async () => {
  const { frame, open, first, second, onConnected } = await setupTest();
  await open();
  const leaving = frame.leave();
  const failure = new Error("offline");
  first.reject(failure);
  await leaving;
  expect(frame.state.error).toBe(failure.message);
  expect(onConnected).not.toHaveBeenCalled();
  second.resolve(account);
  await frame.leave();
  expect(frame.state.frameUrl).toBe("");
  expect(onConnected).toHaveBeenCalledTimes(1);
});

it("reports a failed confirmation without showing it after restart", async () => {
  const { frame, open, first, second, report, onConnected } = await setupTest();
  await open();
  const leaving = frame.leave();
  await frame.cleanup();
  await frame.initialize();
  const failure = new Error("offline");
  first.reject(failure);
  await leaving;
  await vi.waitFor(() =>
    expect(report).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "captureError", error: failure }),
    ),
  );
  expect(frame.state.error).toBeNull();
  expect(onConnected).not.toHaveBeenCalled();
  second.resolve(account);
  await frame.leave();
  expect(onConnected).toHaveBeenCalledTimes(1);
});
