import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { NativeSharedFileService } from "../services/native-shared-file-service";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
} from "./test-welcome-screen-setup";

vi.setConfig({ testTimeout: 30_000 });

const files = (...names: string[]) => ({
  ...emptyShareIntent,
  type: "media" as const,
  files: names.map((fileName) => ({
    path: "file:///" + fileName,
    fileName,
    mimeType: "image/png",
    size: 1,
    width: null,
    height: null,
    duration: null,
  })),
});

async function setup() {
  const t = await setupWelcomeScreenTest({
    inputs: { searchParams: { dataUrl: "memexShareKey" } },
  });
  const requests: XMLHttpRequest[] = [];
  const readers: FileReader[] = [];
  t.app.services.nativeSharedFile = new NativeSharedFileService({
    createRequest() {
      const request = new XMLHttpRequest();
      vi.spyOn(request, "open").mockImplementation(() => {});
      vi.spyOn(request, "send").mockImplementation(() => {});
      vi.spyOn(request, "abort").mockImplementation(() => {});
      Object.defineProperty(request, "response", {
        value: new Blob(["image"]),
      });
      requests.push(request);
      return request;
    },
    createReader() {
      const reader = new FileReader();
      vi.spyOn(reader, "readAsDataURL").mockImplementation(() => {});
      vi.spyOn(reader, "abort").mockImplementation(() => {});
      readers.push(reader);
      return reader;
    },
  });
  const receive = async (...names: string[]) => {
    t.logic.receiveInputs(
      t.nextInputs({ hasShareIntent: true, shareIntent: files(...names) }),
    );
    for (let i = 0; i < 12; i++) await t.flush();
  };
  return { ...t, requests, readers, receive };
}

it("does not start a native read if the task was already cancelled", async () => {
  const t = await setup();
  try {
    const read = t.app.services.nativeSharedFile.readAsDataUrl("a.png");
    expect(t.requests).toHaveLength(0);
    const outcome = await runTask({
      name: "readSharedFiles",
      deps: t.app,
      signal: AbortSignal.abort(),
      task: () => Effect.asVoid(read),
    });
    expect(outcome.kind).toBe("interrupted");
    expect(t.requests).toHaveLength(0);
  } finally {
    await t.logic.cleanup();
  }
});

it("reports request setup exceptions as read failures", async () => {
  const error = new Error("Request unavailable");
  const service = new NativeSharedFileService({
    createRequest() {
      throw error;
    },
    createReader: () => new FileReader(),
  });
  const read = service.readAsDataUrl("a.png");
  expect(await Effect.runPromise(Effect.flip(read))).toBe(error);
});

it.each(["error", "abort"])(
  "releases the reader on native %s without aborting it again",
  async (event) => {
    const t = await setup();
    try {
      const read = t.app.services.nativeSharedFile.readAsDataUrl("a.png");
      const failure = Effect.runPromise(Effect.flip(read));
      t.requests[0].dispatchEvent(new Event("load"));
      const reader = t.readers[0];
      reader.dispatchEvent(new Event(event));
      expect(await failure).toEqual(
        new Error(
          event === "abort"
            ? "Shared file read aborted"
            : "Failed to read shared file",
        ),
      );
      expect([reader.onloadend, reader.onerror, reader.onabort]).toEqual([
        null,
        null,
        null,
      ]);
      expect(reader.abort).not.toHaveBeenCalled();
    } finally {
      await t.logic.cleanup();
    }
  },
);

it("stops both native stages and skips queued files when a new share replaces them", async () => {
  const t = await setup();
  try {
    await t.receive("a.png", "b.png", "queued.png");
    expect(t.requests).toHaveLength(2);
    t.requests[0].dispatchEvent(new Event("load"));
    expect(t.readers).toHaveLength(1);
    await t.receive("new.png");
    expect(t.readers[0].abort).toHaveBeenCalledTimes(1);
    expect(t.requests[1].abort).toHaveBeenCalledTimes(1);
    expect(t.requests[0].onload).toBeNull();
    expect(t.requests[1].onerror).toBeNull();
    expect(t.readers[0].onloadend).toBeNull();
    expect(t.requests).toHaveLength(3);
    expect(t.requests[2].open).toHaveBeenCalledWith(
      "GET",
      "file:///new.png",
      true,
    );
    expect(t.logic.state.forwardedShareItems).toEqual([]);
  } finally {
    await t.logic.cleanup();
  }
  expect(t.requests[2].abort).toHaveBeenCalledTimes(1);
});

it("releases completed and failed reads and forwards images in input order", async () => {
  const t = await setup();
  try {
    await t.receive("a.png", "b.png", "c.png");
    t.requests[1].dispatchEvent(new Event("load"));
    const complete = async (reader: FileReader, value: string) => {
      Object.defineProperty(reader, "result", { value });
      reader.dispatchEvent(new Event("loadend"));
      await t.flush();
    };
    await complete(t.readers[0], "data:image/png;base64,Yg==");
    expect(t.requests).toHaveLength(3);
    t.requests[2].dispatchEvent(new Event("timeout"));
    t.requests[0].dispatchEvent(new Event("load"));
    await complete(t.readers[1], "data:image/png;base64,YQ==");
    for (let i = 0; i < 12; i++) await t.flush();
    expect(t.logic.state.forwardedShareItems).toMatchObject([
      { fileName: "a.png" },
      { fileName: "b.png" },
    ]);
    for (const request of t.requests) {
      expect([
        request.onload,
        request.onerror,
        request.onabort,
        request.ontimeout,
      ]).toEqual([null, null, null, null]);
    }
    for (const reader of t.readers) {
      expect([reader.onloadend, reader.onerror, reader.onabort]).toEqual([
        null,
        null,
        null,
      ]);
      expect(reader.abort).not.toHaveBeenCalled();
    }
  } finally {
    await t.logic.cleanup();
  }
});

it("cancels the old account's reads when the account changes", async () => {
  const t = await setup();
  try {
    const signIn = (sub: string) =>
      t.app.globalLogic.plugins.auth.setNativeAuthSession({
        accessToken: [
          btoa(JSON.stringify({ alg: "none" })),
          btoa(
            JSON.stringify({ sub, iss: "http://127.0.0.1:54321/api/v1/auth" }),
          ),
          "signature",
        ].join("."),
        refreshToken: "refresh",
        expiresAt: Date.now() / 1000 + 3600,
        tokenType: "bearer",
        providerToken: null,
        providerRefreshToken: null,
      });
    signIn("first");
    await t.receive("a.png", "b.png", "c.png");
    signIn("second");
    await t.flush();
    expect(t.requests).toHaveLength(2);
    for (const request of t.requests)
      expect(request.abort).toHaveBeenCalledTimes(1);
    expect(t.logic.state.forwardedShareItems).toEqual([]);
  } finally {
    await t.logic.cleanup();
  }
});
