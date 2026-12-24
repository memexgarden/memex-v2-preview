import { expect, it } from "vitest";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { setupSharedReadApp } from "./test-fixtures/shared-read-app";

type Modules = Awaited<ReturnType<typeof setupSharedReadApp>>["bgModules"];

/** Each background read with the last path segment of its database request. */
const reads: [
  path: string,
  module: "entitlements" | "libraryResources" | "settings" | "userProfile",
  name: string,
  read: (modules: Modules) => Promise<unknown>,
][] = [
  [
    "list_library_resources",
    "libraryResources",
    "listResources",
    (modules) => modules.libraryResources.listResources({}),
  ],
  [
    "memex_get_current_user_entitlements",
    "entitlements",
    "getFreshEntitlements",
    (modules) => modules.entitlements.getFreshEntitlements(),
  ],
  [
    "memex_get_current_user_settings",
    "settings",
    "getSettingsForSettingsRoute",
    (modules) => modules.settings.getSettingsForSettingsRoute(),
  ],
  [
    "user_profiles",
    "settings",
    "getMcpApiKey",
    (modules) => modules.settings.getMcpApiKey(),
  ],
  [
    "user_public_profiles",
    "userProfile",
    "fetchCurrentPublicProfile",
    (modules) => modules.userProfile.fetchCurrentPublicProfile(),
  ],
  [
    "is_memex_handle_available",
    "userProfile",
    "checkMemexHandleAvailability",
    (modules) =>
      modules.userProfile.checkMemexHandleAvailability({ handle: "ada" }),
  ],
];
const tagReads: [path: string, name: string, (typeof reads)[number][3]][] = [
  [
    "list_library_resources",
    "getTagFolders",
    (modules) => modules.tagPicker.getTagFolders(),
  ],
  [
    "search_user_tags",
    "searchUserTags",
    (modules) => modules.tagPicker.searchUserTags({ query: "a" }),
  ],
];
const callerReads = [
  ...reads.map(([path, , name, read]) => [name, path, read] as const),
  ...tagReads.map(([path, name, read]) => [name, path, read] as const),
];

async function setup() {
  const app = await setupSharedReadApp();
  const caller = new AbortController();
  const forCaller = (app.bgModules as RemoteClient<Modules>)({
    signal: caller.signal,
  });
  return { ...app, caller, forCaller };
}

it.each(callerReads)(
  "%s stops its request with the caller",
  async (_name, path, read) => {
    const app = await setup();
    const gate = app.holdNext(path);
    const result = read(app.forCaller);
    const request = await gate.reached;
    const sent = app.paths.length;
    app.caller.abort();

    await expect(result).rejects.toBe(app.caller.signal.reason);
    expect(request.signal.aborted).toBe(true);
    gate.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.paths).toHaveLength(sent);
    expect(app.capturedErrors).toEqual([]);
  },
);

// The handle check needs no session.
it.each(
  callerReads.filter(([name]) => name !== "checkMemexHandleAvailability"),
)(
  "%s sends no request when the caller leaves during the session check",
  async (_name, path, read) => {
    const app = await setup();
    const { auth } = app.services;
    const lookup = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      started.resolve();
      await lookup.promise;
      return getCurrentUser();
    };
    const sent = app.paths.filter((entry) => entry === path).length;
    const result = read(app.forCaller);
    await started.promise;
    app.caller.abort();

    await expect(result).rejects.toBe(app.caller.signal.reason);
    lookup.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.paths.filter((entry) => entry === path)).toHaveLength(sent);
    expect(app.capturedErrors).toEqual([]);
  },
);

it.each(reads)(
  "stops the %s request when the %s module closes (%s)",
  async (path, module, _name, read) => {
    const app = await setup();
    const gate = app.holdNext(path);
    const result = expect(read(app.bgModules)).rejects.toMatchObject({
      name: "AbortError",
    });
    const request = await gate.reached;
    await app.modules[module].cleanup();

    await result;
    expect(request.signal.aborted).toBe(true);
  },
);
