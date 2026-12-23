import {
  memexExtensionPairingMessageSchema,
  memexPendingPairingSchema,
} from "@app/common/features/self-hosting/utils/pairing";
import type { MemexAuthSessionClient } from "@/features/auth/types";
import {
  MEMEX_PENDING_PAIRING_STORAGE_KEY,
  permissionPatternForOrigin,
  type MemexBackendProfile,
  type MemexBackendProfileStore,
} from "./profiles";
import type { BackendProfileHttpServiceInterface } from "../services/types";
import { readExtensionStorage } from "./extension-storage";

/**
 * Signs a profile in with the code that its server's pairing page sends. The
 * message must match the pending request, its origin and its page, and the
 * profile must stay the same until the session is stored.
 */
export async function completeExtensionPairing({
  message,
  sender,
  backendProfileHttp,
  getPairingAuth,
  loadBackendProfileStore,
  withBackendProfileStoreLock,
}: {
  message: unknown;
  sender: chrome.runtime.MessageSender;
  backendProfileHttp: Pick<
    BackendProfileHttpServiceInterface,
    "exchangePairingCode"
  >;
  getPairingAuth: (
    profile: MemexBackendProfile,
  ) => Pick<MemexAuthSessionClient, "restoreSession">;
  loadBackendProfileStore: () => Promise<MemexBackendProfileStore>;
  withBackendProfileStoreLock: <T>(work: () => Promise<T>) => Promise<T>;
}): Promise<{ status: "success" }> {
  if (
    sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 ||
    sender.tab?.id == null
  ) {
    throw new Error("Pairing must come from the Memex content bridge");
  }
  const payload = memexExtensionPairingMessageSchema.parse(message);
  const pending = memexPendingPairingSchema.parse(
    await readExtensionStorage<unknown>(MEMEX_PENDING_PAIRING_STORAGE_KEY),
  );
  const senderUrl = sender.url
    ? new URL(sender.url)
    : sender.tab.url
      ? new URL(sender.tab.url)
      : null;
  if (
    pending.expiresAt <= Date.now() ||
    senderUrl?.origin !== pending.origin ||
    payload.instanceId !== pending.instanceId ||
    payload.nonce !== pending.nonce
  ) {
    throw new Error("Pairing message does not match a pending request");
  }
  const hasPermission = await chrome.permissions.contains({
    origins: [permissionPatternForOrigin(pending.origin)],
  });
  if (!hasPermission) {
    throw new Error("Instance origin permission was revoked");
  }
  const store = await loadBackendProfileStore();
  const profile = store.profiles.find(
    (entry) => entry.id === pending.profileId,
  );
  if (!profile) throw new Error("Pairing profile no longer exists");
  const expectedPairingUrl = new URL(profile.discovery.extensionPairingUrl);
  if (
    senderUrl?.origin !== expectedPairingUrl.origin ||
    senderUrl.pathname.replace(/\/+$/, "") !==
      expectedPairingUrl.pathname.replace(/\/+$/, "")
  ) {
    throw new Error("Pairing page is not authorized");
  }
  const session = await backendProfileHttp.exchangePairingCode({
    publicOrigin: profile.discovery.publicOrigin,
    instanceId: payload.instanceId,
    nonce: payload.nonce,
    code: payload.code,
  });
  await withBackendProfileStoreLock(async () => {
    const current = await loadBackendProfileStore();
    if (
      !current.profiles.some(
        (entry) =>
          entry.id === profile.id &&
          entry.authStorageKey === profile.authStorageKey &&
          entry.discovery.publicOrigin === profile.discovery.publicOrigin,
      )
    ) {
      throw new Error("Pairing profile changed during sign-in");
    }
    await getPairingAuth(profile).restoreSession({
      access_token: session.accessToken,
      refresh_token: session.refreshToken,
    });
  });
  await chrome.storage.local.remove(MEMEX_PENDING_PAIRING_STORAGE_KEY);
  return { status: "success" };
}
