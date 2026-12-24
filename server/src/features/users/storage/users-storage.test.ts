import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { UsersStorage, type UserImageObjectStore } from "./users-storage";

/** An object store that keeps its objects in memory. */
function createObjectStore() {
  const objects = new Map<string, unknown>();
  const failure = (code: string) =>
    Object.assign(new Error(`Refused: ${code}`), { code });
  const store: UserImageObjectStore = {
    downloadObject: async ({ bucket, path }) => {
      if (path === "locked.png") {
        return { data: null, error: failure("AccessDenied") };
      }
      const data = objects.get(`${bucket}/${path}`) ?? null;
      return { data, error: data ? null : failure("NoSuchKey") };
    },
    moveObject: async ({ bucket, fromPath, toPath }) => {
      const data = objects.get(`${bucket}/${fromPath}`);
      if (!data) return { error: failure("NoSuchKey") };
      objects.delete(`${bucket}/${fromPath}`);
      objects.set(`${bucket}/${toPath}`, data);
      return { error: null };
    },
    uploadObject: async ({ bucket, path, body, contentType, upsert }) => {
      if (objects.has(`${bucket}/${path}`) && !upsert) {
        return { error: failure("KeyAlreadyExists") };
      }
      objects.set(`${bucket}/${path}`, { body, contentType });
      return { error: null };
    },
  };
  return { objects, users: new UsersStorage(store) };
}

describe("UsersStorage user images", () => {
  it("uploads, replaces, finds and moves an image", async () => {
    const { users, objects } = createObjectStore();
    const image = { path: "a.png", contentType: "image/png" };

    await Effect.runPromise(
      users.uploadUserImageAsset({ ...image, bytes: new Uint8Array([1]) }),
    );
    await Effect.runPromise(
      users.uploadUserImageAsset({ ...image, bytes: new Uint8Array([2]) }),
    );
    await Effect.runPromise(users.moveUserImageAsset("a.png", "b.png"));

    expect([...objects]).toEqual([
      ["images/b.png", { body: new Uint8Array([2]), contentType: "image/png" }],
    ]);
    expect(await Effect.runPromise(users.hasUserImageAsset("b.png"))).toBe(
      true,
    );
    expect(await Effect.runPromise(users.hasUserImageAsset("a.png"))).toBe(
      false,
    );
  });

  it("throws the errors of the object store, except a missing image", async () => {
    const { users } = createObjectStore();

    await expect(
      Effect.runPromise(users.hasUserImageAsset("locked.png")),
    ).rejects.toThrow("AccessDenied");
    await expect(
      Effect.runPromise(users.moveUserImageAsset("a.png", "b.png")),
    ).rejects.toThrow("NoSuchKey");
  });
});
