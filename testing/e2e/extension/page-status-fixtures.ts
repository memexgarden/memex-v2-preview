import { cdpSend, waitFor } from "./cdp.ts";
import type { ExtensionHarness } from "./helpers.ts";
import {
  gatewayJson,
  namespaceEnvironment,
  signInExtensionTestAccountToken,
} from "./fixture-gateway.ts";
import {
  createExtensionTestAccount,
  savePageWithBrowserCopyAsAccount,
  type ExtensionTestUser,
} from "./fixtures.ts";
import type { ExtensionNamespace } from "./namespace.ts";

/** One peer shares the library containing a page note via a viewer grant. */
export async function sharePeerNote(
  namespace: ExtensionNamespace,
  reader: ExtensionTestUser,
  url: string,
  text: string,
) {
  const peer = await createExtensionTestAccount(namespace);
  const pageId = await savePageWithBrowserCopyAsAccount(namespace, peer, {
    url,
  });
  const env = await namespaceEnvironment(namespace);
  const token = await signInExtensionTestAccountToken(namespace, env, peer);
  const call = <T>(name: string, data: object) =>
    gatewayJson<T>(namespace, "/api/v1/functions/" + name, {
      method: "POST",
      headers: {
        "x-memex-key": env.MEMEX_PUBLISHABLE_KEY,
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
      operation: "Prepare peer note via " + name,
    });
  const note = await call<{ entity: { id: string } }>("add-note-to-content", {
    content_id: pageId,
    note: text,
  });
  const { view } = await call<{ view: { id: string } }>("create-view", {
    title: text,
    scope: { version: 1, expression: { type: "library" } },
  });
  await call("share-view", {
    viewId: view.id,
    accessMode: "granted",
    granteeUserIds: [reader.id],
  });
  return note.entity.id;
}

/** A view of the account that lists its whole library. */
export async function createLibraryView(
  namespace: ExtensionNamespace,
  user: ExtensionTestUser,
  title: string,
): Promise<void> {
  const env = await namespaceEnvironment(namespace);
  const token = await signInExtensionTestAccountToken(namespace, env, user);
  await gatewayJson(namespace, "/api/v1/functions/create-view", {
    method: "POST",
    headers: {
      "x-memex-key": env.MEMEX_PUBLISHABLE_KEY,
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      title,
      scope: { version: 1, expression: { type: "library" } },
    }),
    operation: "View creation",
  });
}

/** Restore the shared browser's account settings after exercising the opted-in state. */
export async function enableViewSharing(
  namespace: ExtensionNamespace,
  user: ExtensionTestUser,
) {
  const env = await namespaceEnvironment(namespace);
  const path =
    "/api/v1/rest/user_profiles?id=eq." + encodeURIComponent(user.id);
  const headers = {
    "x-memex-key": env.MEMEX_SERVICE_ROLE_KEY,
    authorization: "Bearer " + env.MEMEX_SERVICE_ROLE_KEY,
    "content-type": "application/json",
  };
  const [existing] = await gatewayJson<
    {
      beta_channel: boolean;
      settings: { featureFlags?: Record<string, boolean> } | null;
    }[]
  >(namespace, path + "&select=beta_channel,settings", {
    headers,
    operation: "Read beta settings",
  });
  if (!existing) throw new Error("Missing extension test profile");
  const update = (profile: typeof existing) =>
    gatewayJson<void>(namespace, path, {
      method: "PATCH",
      headers,
      body: JSON.stringify(profile),
      operation: "Update view sharing for test account",
    });
  await update({
    beta_channel: true,
    settings: {
      ...existing.settings,
      featureFlags: {
        ...existing.settings?.featureFlags,
        sharingViews: true,
      },
    },
  });
  return () => update(existing);
}

/** The API update does not invalidate the profile cached by an already signed-in worker. */
export async function waitForViewSharingProfile(
  extension: ExtensionHarness,
  reader: ExtensionTestUser,
  enabled: boolean,
) {
  const worker = await extension.serviceWorker();
  await waitFor(
    "the signed-in extension to receive its view sharing settings",
    async () => {
      const response = await cdpSend<{ result: { value?: boolean } }>(
        worker.webSocketDebuggerUrl,
        "Runtime.evaluate",
        {
          expression: `(async () => {
                        const key = 'memex-auth-current-user-cache-v1'
                        const user = (await chrome.storage.local.get(key))[key]?.user
                        const sharing = user?.betaChannel === true
                            && user.settings?.featureFlags?.config?.sharingViews === true
                        return user?.id === ${JSON.stringify(reader.id)} && sharing === ${enabled}
                    })()`,
          awaitPromise: true,
          returnByValue: true,
        },
      );
      return response.result.value || null;
    },
    30_000,
  );
}
