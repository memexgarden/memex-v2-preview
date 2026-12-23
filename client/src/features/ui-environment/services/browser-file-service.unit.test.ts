// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { BrowserFileService } from "./browser-file-service";

function setup() {
  const readers: FileReader[] = [];
  const service = new BrowserFileService({
    document,
    createFileReader() {
      const reader = new FileReader();
      readers.push(reader);
      return reader;
    },
    createObjectUrl: URL.createObjectURL,
    revokeObjectUrl: URL.revokeObjectURL,
  });
  return { service, readers };
}

describe("browser file reads", () => {
  it("stops only the cancelled reader and detaches its handlers", async () => {
    const { service, readers } = setup();
    const owner = new AbortController();
    const blob = new Blob([document.documentElement.outerHTML]);
    const effect = service.readBlobAsDataUrl(blob, owner.signal);
    expect(readers).toHaveLength(0);
    const first = Effect.runPromise(effect);
    const second = Effect.runPromise(service.readBlobAsText(blob));
    const aborted = vi.fn();
    readers[0].addEventListener("abort", aborted);
    owner.abort();
    await expect(first).rejects.toBe(owner.signal.reason);
    expect(aborted).toHaveBeenCalledOnce();
    expect(readers[0].onload).toBeNull();
    expect(readers[0].onabort).toBeNull();
    expect(readers[0].onerror).toBeNull();
    await expect(second).resolves.toBe(await blob.text());
  });

  it("rejects a native abort and removes the owner listener", async () => {
    const { service, readers } = setup();
    const owner = new AbortController();
    const remove = vi.spyOn(owner.signal, "removeEventListener");
    const read = Effect.runPromise(
      service.readBlobAsDataUrl(new Blob(), owner.signal),
    );
    readers[0].abort();
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  }, 1000);

  it("does not open a reader after cancellation", async () => {
    const { service, readers } = setup();
    const signal = AbortSignal.abort();
    await expect(
      Effect.runPromise(service.readBlobAsText(new Blob(), signal)),
    ).rejects.toBe(signal.reason);
    expect(readers).toHaveLength(0);
  });
});

it("interrupts the native reader when its fiber stops", async () => {
  const { service, readers } = setup();
  const owner = new AbortController();
  const result = Effect.runPromiseExit(service.readBlobAsText(new Blob()), {
    signal: owner.signal,
  });
  const abort = vi.spyOn(readers[0], "abort");
  owner.abort();
  expect((await result)._tag).toBe("Failure");
  expect(abort).toHaveBeenCalledOnce();
  expect(readers[0].onabort).toBeNull();
});
