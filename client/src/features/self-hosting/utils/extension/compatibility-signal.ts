import { Effect } from "effect";
import type { MemexStoredCompatibility } from "@/features/self-hosting/utils/profiles";
import type { ExtensionUpdateServiceInterface } from "../../services/types";
import { attempt } from "../attempt";
import { writeExtensionStorage } from "../extension-storage";

export const MEMEX_BLOCKED_UPDATE_STORAGE_KEY =
  "memex-self-hosting:blocked-update:v1";

export function requestExtensionUpdateIfAvailable(
  extensionUpdate: ExtensionUpdateServiceInterface,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (!extensionUpdate.canRequestUpdate()) return;
    yield* writeExtensionStorage(MEMEX_BLOCKED_UPDATE_STORAGE_KEY, true);
    yield* attempt(() => extensionUpdate.requestUpdate()).pipe(Effect.ignore);
  });
}

/** Shows the answer of the active server on the toolbar button. */
export function showCompatibility({
  compatibility,
  extensionUpdate,
}: {
  compatibility: MemexStoredCompatibility;
  extensionUpdate: ExtensionUpdateServiceInterface;
}): Effect.Effect<void, unknown> {
  if (!compatibility.blocked) {
    return attempt(() =>
      Promise.all([
        extensionUpdate.setBadgeText(""),
        extensionUpdate.setTitle("Memex"),
        chrome.storage.local.remove(MEMEX_BLOCKED_UPDATE_STORAGE_KEY),
      ]),
    ).pipe(Effect.asVoid);
  }

  const extensionMustUpdate = compatibility.componentToUpdate === "extension";
  return attempt(() =>
    Promise.all([
      extensionUpdate.setBadgeText(extensionMustUpdate ? "EXT" : "SRV"),
      extensionUpdate.setTitle(
        extensionMustUpdate
          ? `Memex extension update required: ${compatibility.message}`
          : `Memex server update required: ${compatibility.message}`,
      ),
    ]),
  ).pipe(Effect.asVoid);
}
