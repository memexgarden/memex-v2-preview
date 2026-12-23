import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { VoiceCaptureBusyError } from "../utils/voice-capture-busy-error";
import { VoiceCaptureService } from "./voice-capture-service";

it("releases a late microphone grant without taking ownership from a newer request", async () => {
  const old = Promise.withResolvers<{
    getTracks(): Pick<MediaStreamTrack, "stop">[];
  }>();
  const denied = new DOMException("Permission denied", "NotAllowedError");
  const getUserMedia = vi
    .fn()
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(denied);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const capture = new VoiceCaptureService();
  const owner = new AbortController();
  const options = { onSample: vi.fn(), sampleIntervalMs: 80 };
  const start = capture.start({ ...options, signal: owner.signal });
  expect(getUserMedia).not.toHaveBeenCalled();
  const first = Effect.runPromise(start);
  owner.abort();
  const next = Effect.runPromise(capture.start(options));
  const stop = vi.fn();
  old.resolve({ getTracks: () => [{ stop }] });

  const results = await Promise.allSettled([first, next]);
  expect(results).toEqual([
    { status: "rejected", reason: owner.signal.reason },
    { status: "rejected", reason: denied },
  ]);
  expect(stop).toHaveBeenCalledOnce();
  expect(options.onSample).not.toHaveBeenCalled();
});

it("releases permission granted after the waiting fiber was interrupted", async () => {
  const grant = Promise.withResolvers<Pick<MediaStream, "getTracks">>();
  const getUserMedia = vi.fn(() => grant.promise);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const owner = new AbortController();
  const capture = new VoiceCaptureService();
  const options = { onSample: vi.fn(), sampleIntervalMs: 80 };
  const result = Effect.runPromiseExit(capture.start(options), {
    signal: owner.signal,
  });
  expect(getUserMedia).toHaveBeenCalledOnce();
  owner.abort();
  expect((await result)._tag).toBe("Failure");
  const getTracks = vi.fn(() => []);
  grant.resolve({ getTracks });
  await grant.promise;
  expect(getTracks).toHaveBeenCalledOnce();
  expect(options.onSample).not.toHaveBeenCalled();
});

it("keeps a busy request out and releases the stream if recorder setup fails", async () => {
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  const failure = new DOMException("Unsupported media", "NotSupportedError");
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("MediaRecorder", function MediaRecorder() {
    throw failure;
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const capture = new VoiceCaptureService();
  const start = capture.start({ onSample: vi.fn(), sampleIntervalMs: 80 });
  const first = Effect.runPromise(start);
  const second = Effect.runPromise(start);
  await Promise.all([
    expect(first).rejects.toBe(failure),
    expect(second).rejects.toBeInstanceOf(VoiceCaptureBusyError),
  ]);
  expect(getUserMedia).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
});
