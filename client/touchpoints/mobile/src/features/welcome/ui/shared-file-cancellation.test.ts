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

const sessionFor = (sub: string) => ({
  accessToken: [
    btoa(JSON.stringify({ alg: "none" })),
    btoa(JSON.stringify({ sub, iss: "http://127.0.0.1:54321/api/v1/auth" })),
    "signature",
  ].join("."),
  refreshToken: "refresh",
  expiresAt: Date.now() / 1000 + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});

it("retires the old account's share when the account changes", async () => {
  const t = await setup();
  try {
    const { auth } = t.app.globalLogic.plugins;
    const resize = async (width: number) => {
      t.logic.receiveInputs(
        t.nextInputs({
          windowDimensions: { width, height: 390, scale: 3, fontScale: 1 },
        }),
      );
      await t.flush();
    };
    auth.setNativeAuthSession(sessionFor("first"));
    await t.receive("a.png", "b.png", "c.png");
    auth.setNativeAuthSession(sessionFor("second"));
    await t.flush();
    expect(t.requests).toHaveLength(2);
    for (const request of t.requests)
      expect(request.abort).toHaveBeenCalledTimes(1);
    // Another event can arrive before the app cleared the intent.
    await resize(844);
    expect(t.requests).toHaveLength(2);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    expect(t.logic.state.forwardedShareItems).toEqual([]);

    // The new account can share the same photo.
    t.logic.receiveInputs(
      t.nextInputs({ hasShareIntent: false, shareIntent: emptyShareIntent }),
    );
    await t.receive("a.png");
    expect(t.requests).toHaveLength(3);
  } finally {
    await t.logic.cleanup();
  }
});

it("does not read a failed share again for the next account", async () => {
  const t = await setup();
  try {
    const { auth } = t.app.globalLogic.plugins;
    const read = vi
      .spyOn(t.app.services.nativeSharedFile, "readAsDataUrl")
      .mockReturnValue(Effect.die(new Error("Reader unavailable")));
    auth.setNativeAuthSession(sessionFor("first"));
    await t.receive("a.png");
    expect(read).toHaveBeenCalledTimes(1);
    auth.setNativeAuthSession(sessionFor("second"));
    await t.receive("a.png");
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    await t.logic.cleanup();
  }
});

it("keeps a photo when the session is restored while the screen closes", async () => {
  const t = await setup();
  try {
    vi.spyOn(t.app.services.nativeSharedFile, "readAsDataUrl").mockReturnValue(
      Effect.succeed("data:image/png;base64,YQ=="),
    );
    await t.receive("a.png");
    expect(t.logic.state.forwardedShareItems).toMatchObject([
      { fileName: "a.png" },
    ]);
    const closed = t.logic.cleanup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(sessionFor("first"));
    await closed;

    await t.logic.initialize();
    await t.flush();
    expect(t.logic.state.forwardedShareItems).toMatchObject([
      { fileName: "a.png", recipientUserId: "first" },
    ]);
  } finally {
    await t.logic.cleanup();
  }
});

it.each(["before", "after"])(
  "keeps a photo read %s session restoration with the restored account",
  async (timing) => {
    const t = await setup();
    const { globalLogic, storage } = t.app;
    try {
      await storage.nativeAuthSession.setAuthSession(sessionFor("first"));
      const restore = Promise.withResolvers<void>();
      const getItem = storage.asyncStorage.getItem.bind(storage.asyncStorage);
      vi.spyOn(storage.asyncStorage, "getItem").mockImplementation(
        async (key) => {
          if (key.includes("native-auth-session")) await restore.promise;
          return getItem(key);
        },
      );
      const load = globalLogic.initialize();
      await t.receive("a.png");
      expect(t.requests).toHaveLength(1);

      const finishRead = async () => {
        t.requests[0].dispatchEvent(new Event("load"));
        Object.defineProperty(t.readers[0], "result", {
          value: "data:image/png;base64,YQ==",
        });
        t.readers[0].dispatchEvent(new Event("loadend"));
        for (let i = 0; i < 12; i++) await t.flush();
      };
      if (timing === "before") await finishRead();
      restore.resolve();
      await load;
      expect(globalLogic.plugins.auth.state.currentUserId).toBe("first");
      expect(t.requests[0].abort).not.toHaveBeenCalled();
      if (timing === "after") await finishRead();
      const preload = () =>
        t.viewModel().webViewInjectedJavaScriptBeforeContentLoaded;
      expect(preload()).toContain("a.png");
      expect(t.logic.state.forwardedShareItems).toMatchObject([
        { fileName: "a.png", recipientUserId: "first" },
      ]);
      globalLogic.plugins.auth.setNativeAuthSession(sessionFor("second"));
      await t.flush();
      expect(preload()).not.toContain("a.png");
      expect(t.logic.state.forwardedShareItems).toEqual([]);
    } finally {
      await t.logic.cleanup();
      await globalLogic.cleanup();
    }
  },
);

it("keeps a shared image link when the stored session is restored", async () => {
  const t = await setup();
  const { globalLogic, storage } = t.app;
  const url = "https://example.com/pic.png";
  try {
    await storage.nativeAuthSession.setAuthSession(sessionFor("first"));
    t.logic.receiveInputs(
      t.nextInputs({
        hasShareIntent: true,
        shareIntent: { ...emptyShareIntent, type: "weburl", webUrl: url },
      }),
    );
    for (let i = 0; i < 12; i++) await t.flush();
    await globalLogic.initialize();
    for (let i = 0; i < 12; i++) await t.flush();
    expect(t.logic.state.forwardedShareItems).toMatchObject([
      { kind: "url", value: url },
    ]);
  } finally {
    await t.logic.cleanup();
    await globalLogic.cleanup();
  }
});
