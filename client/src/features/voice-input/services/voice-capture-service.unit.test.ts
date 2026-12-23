import { expect, it, onTestFinished, vi } from "vitest";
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
  const first = capture.start({ ...options, signal: owner.signal });
  owner.abort();
  const next = capture.start(options);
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
