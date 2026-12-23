import { Effect } from "effect";

export async function openOptionsTab({
  webExtAPIs,
  requestAutoUpdate,
}: {
  webExtAPIs: typeof chrome;
  requestAutoUpdate?: boolean;
}): Promise<void> {
  let url = webExtAPIs.runtime.getURL("options.html");
  if (requestAutoUpdate) {
    url += "?request_auto_update=true";
  }
  await webExtAPIs.tabs.create({ url });
}

export function openAutoUpdatePermissionPopup({
  webExtAPIs,
  tabId,
}: {
  webExtAPIs: typeof chrome;
  tabId?: number;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => {
      let url = webExtAPIs.runtime.getURL(
        "options.html?request_permissions=auto-update",
      );
      if (tabId) {
        url += `&tabId=${tabId}`;
      }

      await webExtAPIs.windows.create({
        url,
        type: "popup",
        width: 450,
        height: 350,
        focused: true,
      });
    },
    catch: (error) => error,
  });
}
