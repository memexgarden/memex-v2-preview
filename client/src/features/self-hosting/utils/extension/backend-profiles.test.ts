import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { MemexCompatibilityResponse } from "@app/common/features/self-hosting/utils/contracts";
import {
  addBackendProfile,
  getActiveBackendProfile,
  initializeExtensionBackendProfile,
  isConfiguredExternalOrigin,
} from "./backend-profiles";
import { loadBackendProfileStore } from "./backend-profile-store";
import {
  HOSTED_ID,
  HOSTED_ORIGIN,
  LAB_ID,
  LAB_ORIGIN,
  NOW,
  TEAM_ID,
  TEAM_ORIGIN,
  configure,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
  runtimeConfig,
} from "./test-backend-profile-runtime";
import { EXTENSION_VERSION, instanceDiscovery } from "./test-extension-browser";

vi.mock("@app/common/features/self-hosting/utils/min-server-version", () => ({
  MEMEX_MIN_SERVER_VERSION: "2.0.0",
}));

const STORE_KEY = "memex-self-hosting:backend-profiles:v1";
const COMPATIBILITY_KEY = "memex-self-hosting:compatibility:v1";

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let browser: (typeof runtime)["browser"];

beforeEach(() => {
  runtime = createBackendProfileRuntime();
  browser = runtime.browser;
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

describe("default server", () => {
  it("describes Memex Cloud without a request and keeps the store unwritten", async () => {
    const profile = await initializeExtensionBackendProfile();

    expect(profile).toEqual({
      id: HOSTED_ID,
      kind: "hosted",
      authStorageKey: `memex-auth:${HOSTED_ID}:${HOSTED_ORIGIN}`,
      createdAt: NOW,
      lastUsedAt: NOW,
      discovery: {
        schemaVersion: 2,
        instanceId: HOSTED_ID,
        displayName: "Memex Cloud",
        serverVersion: EXTENSION_VERSION,
        protocolVersion: expect.any(Number),
        minExtensionVersion: "0.0.0",
        maxExtensionVersion: null,
        recommendedExtensionVersion: EXTENSION_VERSION,
        compatibilityUrl: `${HOSTED_ORIGIN}/api/compatibility`,
        publicOrigin: HOSTED_ORIGIN,
        appUrl: `${HOSTED_ORIGIN}/dashboard`,
        apiUrl: `${HOSTED_ORIGIN}/api`,
        functionsUrl: `${HOSTED_ORIGIN}/api/v1/functions`,
        providerRuntimeUrl: `${HOSTED_ORIGIN}/api/provider`,
        transcriptionUrl: `${HOSTED_ORIGIN}/api/transcription`,
        publishableKey: "mx_publishable_cloud",
        authUrl: `${HOSTED_ORIGIN}/auth`,
        extensionPairingUrl: `${HOSTED_ORIGIN}/auth/extension-pairing`,
        adminUrl: `${HOSTED_ORIGIN}/settings`,
        serverUpdateUrl: `${HOSTED_ORIGIN}/settings`,
        authApiUrl: `${HOSTED_ORIGIN}/api/v1/auth`,
        storageUrl: `${HOSTED_ORIGIN}/api/v1/storage`,
        realtimeUrl: "wss://memex.garden/api/v1/realtime",
        imagesUrl: `${HOSTED_ORIGIN}/media`,
        mediaUrl: `${HOSTED_ORIGIN}/media`,
        permissionOrigins: [`${HOSTED_ORIGIN}/*`],
        extensionIds: ["jafcdndekgfbdajgmkiogbjackacckdp"],
        capabilities: { emailAuth: true, crossInstanceCollaboration: false },
      },
    });
    expect(browser.stored(STORE_KEY)).toBeUndefined();
    expect(runtimeConfig()).toMatchObject({
      publicOrigin: HOSTED_ORIGIN,
    });
  });

  it("uses the local web app and its permission in a local runtime", async () => {
    configure({
      hostedAppOrigin: "http://localhost:8787",
      hostedWebAppOrigin: "http://localhost:3002",
      bundledWebAppOrigin: "http://localhost:3002",
      isLocalWebRuntime: true,
    });

    const { kind, discovery } = await initializeExtensionBackendProfile({
      persistDefault: true,
    });

    expect(kind).toBe("hosted");
    expect(discovery).toMatchObject({
      publicOrigin: "http://localhost:8787",
      appUrl: "http://localhost:3002/dashboard",
      realtimeUrl: "ws://localhost:8787/api/v1/realtime",
      permissionOrigins: ["http://localhost:8787/*", "http://localhost:3002/*"],
    });
    expect(browser.stored(STORE_KEY)).toMatchObject({
      defaultPublicOrigin: "http://localhost:8787",
      activeProfileId: HOSTED_ID,
    });
  });

  it("does not hold the store while a new default server answers", async () => {
    runtime.addServer(LAB_ORIGIN, LAB_ID);
    const release = browser.holdDiscovery(LAB_ORIGIN);
    configure({ hostedAppOrigin: LAB_ORIGIN });
    const starting = initializeExtensionBackendProfile({
      persistDefault: true,
    });
    await browser.discoveryStarted(LAB_ORIGIN);

    expect((await navigator.locks.query()).held).toEqual([]);
    release();
    await expect(starting).resolves.toMatchObject({ id: LAB_ID });
    expect(browser.stored(STORE_KEY)).toMatchObject({
      activeProfileId: LAB_ID,
    });
  });

  it.each(["cancel", "timeout"])("stops discovery on %s", async (end) => {
    runtime.addServer(LAB_ORIGIN, LAB_ID);
    const release = browser.holdDiscovery(LAB_ORIGIN);
    configure({ hostedAppOrigin: LAB_ORIGIN });
    const owner = new AbortController();
    const pending = runBoundaryEffect(loadBackendProfileStore(), {
      signal: owner.signal,
    });
    const request = await browser.discoveryStarted(LAB_ORIGIN);
    const failure = expect(pending).rejects.toThrow(
      end === "timeout" ? "did not answer within 15 seconds" : undefined,
    );
    if (end === "timeout") await vi.advanceTimersByTimeAsync(15_000);
    else owner.abort();
    try {
      await failure;
      expect(request?.aborted).toBe(true);
    } finally {
      release();
    }
  });

  it("follows a new default server unless another server is active", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    runtime.addServer(LAB_ORIGIN, LAB_ID);
    await initializeExtensionBackendProfile({ persistDefault: true });
    configure({ hostedAppOrigin: LAB_ORIGIN });
    await expect(getActiveBackendProfile()).resolves.toMatchObject({
      id: LAB_ID,
      kind: "self-hosted",
    });

    configure();
    await runBoundaryEffect(addBackendProfile(TEAM_ORIGIN));
    configure({ hostedAppOrigin: LAB_ORIGIN });
    await expect(getActiveBackendProfile()).resolves.toMatchObject({
      id: TEAM_ID,
    });
  });

  it("accepts the origins of the stored servers only", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runBoundaryEffect(addBackendProfile(TEAM_ORIGIN));

    for (const [url, accepted] of [
      [`${TEAM_ORIGIN}/dashboard`, true],
      [`${HOSTED_ORIGIN}/x`, true],
      [`${LAB_ORIGIN}/`, false],
      ["not a url", false],
      [undefined, false],
    ] as const) {
      expect(await isConfiguredExternalOrigin(url), url).toBe(accepted);
    }
  });
});

describe("server commands", () => {
  beforeEach(() => runtime.startBackground());

  it("adds a server, makes it active and reloads the extension", async () => {
    browser.instances.set(TEAM_ORIGIN, instanceDiscovery(TEAM_ORIGIN, TEAM_ID));
    expect(
      await runtime.command({ action: "add", origin: "team.example" }),
    ).toEqual({
      ok: false,
      error: "Allow Memex to access this address, then add the server again.",
    });

    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    expect(
      await runtime.command({ action: "add", origin: "team.example" }),
    ).toMatchObject({
      ok: true,
      reloadRequired: true,
      profile: { id: TEAM_ID, kind: "self-hosted" },
    });
    expect(await runtime.command({ action: "list" })).toMatchObject({
      ok: true,
      compatibility: {},
      store: {
        activeProfileId: TEAM_ID,
        profiles: [{ id: HOSTED_ID }, { id: TEAM_ID }],
      },
    });
    expect(browser.reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(browser.reload).toHaveBeenCalledOnce();
  });

  it("refuses a server that claims the ID of another server", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });

    for (const id of [HOSTED_ID, TEAM_ID]) {
      runtime.addServer(LAB_ORIGIN, id);
      expect(
        await runtime.command({ action: "add", origin: LAB_ORIGIN }),
      ).toEqual({
        ok: false,
        error:
          "lab.example has the same ID as another server in the list, so Memex cannot add it.",
      });
    }
  });

  it("switches between servers and records the use", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    vi.setSystemTime(NOW + 5_000);

    expect(
      await runtime.command({ action: "switch", profileId: LAB_ID }),
    ).toEqual({
      ok: false,
      error: "The Memex server is no longer in the list.",
    });
    expect(
      await runtime.command({ action: "switch", profileId: HOSTED_ID }),
    ).toEqual({
      ok: true,
      reloadRequired: true,
    });
    expect(await runBoundaryEffect(loadBackendProfileStore())).toMatchObject({
      activeProfileId: HOSTED_ID,
      profiles: [{ lastUsedAt: NOW + 5_000 }, { lastUsedAt: NOW }],
    });
  });

  it("removes a server with its session and its unused permission", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    await runtime.signIn(TEAM_ORIGIN, TEAM_ID, "account");
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBe("account");

    expect(
      await runtime.command({ action: "remove", profileId: HOSTED_ID }),
    ).toEqual({
      ok: false,
      error: "The default Memex server cannot be removed",
    });
    expect(
      await runtime.command({ action: "remove", profileId: TEAM_ID }),
    ).toEqual({
      ok: true,
      reloadRequired: true,
    });
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBeUndefined();
    expect(browser.grantedOrigins).toEqual(new Set());
    expect(await runBoundaryEffect(loadBackendProfileStore())).toMatchObject({
      activeProfileId: HOSTED_ID,
      profiles: [{ id: HOSTED_ID }],
    });
  });

  it("does not sign in again to a removed server before the reload", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    await runtime.signIn(TEAM_ORIGIN, TEAM_ID, "account");

    await runtime.command({ action: "remove", profileId: TEAM_ID });
    const signedIn = vi.fn();
    void runtime
      .signInThroughLink(TEAM_ORIGIN, TEAM_ID, "account")
      .then(signedIn, () => undefined);

    await vi.waitFor(async () =>
      expect((await navigator.locks.query()).pending).toHaveLength(1),
    );
    expect(signedIn).not.toHaveBeenCalled();
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBeUndefined();
  });

  it("removes a server whose sign-in does not end", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    void navigator.locks
      .request(
        `lock:memex-auth:${TEAM_ID}:${TEAM_ORIGIN}`,
        () => new Promise(() => undefined),
      )
      .catch(() => undefined);
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(
      AbortSignal.abort(new DOMException("Timeout", "TimeoutError")),
    );

    expect(
      await runtime.command({ action: "remove", profileId: TEAM_ID }),
    ).toEqual({ ok: true, reloadRequired: true });
    expect(await runBoundaryEffect(loadBackendProfileStore())).toMatchObject({
      profiles: [{ id: HOSTED_ID }],
    });
  });

  it("removes a server whose origin the browser does not take back", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    await runtime.signIn(TEAM_ORIGIN, TEAM_ID, "account");
    browser.requireAllOrigins();

    expect(
      await runtime.command({ action: "remove", profileId: TEAM_ID }),
    ).toEqual({ ok: true, reloadRequired: true });
    expect(await runBoundaryEffect(loadBackendProfileStore())).toMatchObject({
      activeProfileId: HOSTED_ID,
      profiles: [{ id: HOSTED_ID }],
    });
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBeUndefined();
  });

  it("completes a removal again after the storage failed", async () => {
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
    await runtime.signIn(TEAM_ORIGIN, TEAM_ID, "account");
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBe("account");
    vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
      new Error("Disk full"),
    );

    const remove = () =>
      runtime.command({ action: "remove", profileId: TEAM_ID });
    expect(await remove()).toEqual({ ok: false, error: "Disk full" });
    expect(await runBoundaryEffect(loadBackendProfileStore())).toMatchObject({
      activeProfileId: TEAM_ID,
    });
    expect(await remove()).toEqual({ ok: true, reloadRequired: true });
    expect(runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID)).toBeUndefined();
  });

  it("answers extension pages only", async () => {
    const refusal = {
      ok: false,
      error: "Only pages from this extension can change server settings",
    };
    const { id, url } = browser.extensionPage;
    for (const sender of [
      { id, url: `${TEAM_ORIGIN}/page` },
      { id: "abcdefghijklmnopabcdefghijklmnop", url },
      { id },
      { id, url: "not a url" },
    ]) {
      expect(await runtime.command({ action: "list" }, sender)).toEqual(
        refusal,
      );
    }
    expect(
      await browser.send({ type: "OTHER" }, browser.extensionPage),
    ).toBeUndefined();
  });

  it("opens the server settings from the toolbar menu and the in-page notice", async () => {
    const notice = { type: "MEMEX_SERVER_UPDATE_NOTICE" };
    const [[menuId, menu]] = [...browser.menus];
    expect(menu).toEqual({
      title: "Memex server settings",
      contexts: ["action"],
    });
    browser.clickMenu("another-menu");
    browser.clickMenu(menuId);
    expect(browser.openedTabs).toEqual([
      `chrome-extension://${browser.extensionPage.id}/options.html#instances`,
    ]);

    const page = { id: browser.extensionPage.id, url: "https://news.example/" };
    expect(
      await browser.send({ ...notice, action: "open-settings" }, page),
    ).toEqual({ ok: true });
    expect(browser.extensionUpdate.openExtensionPage).toHaveBeenCalledWith(
      "options.html#instances",
    );
    expect(await browser.send({ ...notice, action: "status" }, page)).toEqual({
      ok: true,
      required: false,
      isAdmin: null,
      signedIn: null,
    });
    expect(
      await browser.send({ ...notice, action: "status" }, { id: "other" }),
    ).toEqual({
      ok: false,
      error: "Server update notices come from Memex only",
    });
  });
});

describe("compatibility check", () => {
  const answer: MemexCompatibilityResponse = {
    status: "extension_update_required",
    blocked: true,
    componentToUpdate: "extension",
    message: "Update the extension.",
    clientVersion: EXTENSION_VERSION,
    serverVersion: "2.1.0",
    protocolVersion: 1,
    minExtensionVersion: "4.0.0",
    maxExtensionVersion: null,
    recommendedExtensionVersion: "4.0.0",
    compatibilityRecordId: "record",
    helpUrl: "https://help.example/update",
  };
  const badge = () => browser.extensionUpdate.setBadgeText.mock.calls;

  beforeEach(async () => {
    runtime.startBackground();
    runtime.addServer(TEAM_ORIGIN, TEAM_ID);
    await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  });

  it("stores the answer of the active server beside the others and shows it", async () => {
    browser.store(COMPATIBILITY_KEY, { [LAB_ID]: { profileId: LAB_ID } });
    runtime.http.getCompatibility.mockReturnValue(Effect.succeed(answer));

    const compatibility = {
      profileId: TEAM_ID,
      status: "extension_update_required",
      blocked: true,
      componentToUpdate: "extension",
      message: "Update the extension.",
      serverVersion: "2.1.0",
      extensionVersion: EXTENSION_VERSION,
      checkedAt: NOW,
      helpUrl: "https://help.example/update",
    };
    expect(await runtime.command({ action: "check-compatibility" })).toEqual({
      ok: true,
      compatibility,
    });
    expect(runtime.http.getCompatibility).toHaveBeenCalledWith({
      publicOrigin: TEAM_ORIGIN,
      extensionVersion: EXTENSION_VERSION,
      instanceId: TEAM_ID,
    });
    expect(browser.stored(COMPATIBILITY_KEY)).toEqual({
      [LAB_ID]: { profileId: LAB_ID },
      [TEAM_ID]: compatibility,
    });
    expect(badge()).toEqual([["EXT"]]);
  });

  it("keeps both answers of two servers that answer together", async () => {
    runtime.addServer(LAB_ORIGIN, LAB_ID);
    await runtime.command({ action: "add", origin: LAB_ORIGIN });
    runtime.http.getCompatibility.mockReturnValue(Effect.succeed(answer));

    await Promise.all(
      [TEAM_ID, LAB_ID].map((profileId) =>
        runtime.command({ action: "check-compatibility", profileId }),
      ),
    );

    expect(browser.stored(COMPATIBILITY_KEY)).toMatchObject({
      [TEAM_ID]: { profileId: TEAM_ID },
      [LAB_ID]: { profileId: LAB_ID },
    });
  });

  it("lets the user change servers while the browser looks for an update", async () => {
    runtime.http.getCompatibility.mockReturnValue(Effect.succeed(answer));
    browser.extensionUpdate.canRequestUpdate = () => true;
    const updateCheck = Promise.withResolvers<undefined>();
    browser.extensionUpdate.requestUpdate.mockReturnValue(updateCheck.promise);

    const checking = runtime.command({ action: "check-compatibility" });
    await vi.waitFor(() =>
      expect(browser.extensionUpdate.requestUpdate).toHaveBeenCalledOnce(),
    );
    expect((await navigator.locks.query()).held).toEqual([]);
    updateCheck.resolve(undefined);
    expect(await checking).toMatchObject({ ok: true });
  });

  it("reads the error code of a refused client", async () => {
    const { status: errorCode, helpUrl: _, ...rest } = answer;
    runtime.http.getCompatibility.mockReturnValue(
      Effect.succeed({
        ...rest,
        error: "memex_incompatible_client",
        errorCode,
      }),
    );

    const result = await runtime.command({ action: "check-compatibility" });

    expect(result).toMatchObject({ compatibility: { status: errorCode } });
    expect(result).not.toHaveProperty("compatibility.helpUrl");
  });

  it("asks for a server update when the server is below the minimum", async () => {
    runtime.http.getCompatibility.mockReturnValue(
      Effect.succeed({
        ...answer,
        status: "compatible",
        blocked: false,
        componentToUpdate: null,
        serverVersion: "1.9.9",
      }),
    );

    expect(
      await runtime.command({ action: "check-compatibility" }),
    ).toMatchObject({
      compatibility: {
        status: "server_update_required",
        blocked: true,
        componentToUpdate: "server",
        message:
          "This extension needs Memex server 2.0.0 or newer. The server runs 1.9.9.",
      },
    });
    expect(badge()).toEqual([["SRV"]]);
  });

  it("answers for Memex Cloud itself, without a signal when it is not active", async () => {
    expect(
      await runtime.command({
        action: "check-compatibility",
        profileId: HOSTED_ID,
      }),
    ).toMatchObject({
      compatibility: {
        status: "compatible",
        blocked: false,
        message: "The extension is connected to Memex Cloud.",
        serverVersion: EXTENSION_VERSION,
      },
    });
    expect(runtime.http.getCompatibility).not.toHaveBeenCalled();
    expect(badge()).toEqual([]);
    expect(
      await runtime.command({
        action: "check-compatibility",
        profileId: LAB_ID,
      }),
    ).toEqual({
      ok: false,
      error: "The Memex server is no longer in the list.",
    });
  });
});
