import { Effect } from "effect";
import {
  memexExtensionPairingMessageSchema,
  memexPendingPairingSchema,
} from "@app/common/features/self-hosting/utils/pairing";
import type { MemexAuthSessionClient } from "@/features/auth/types";
import {
  MEMEX_PENDING_PAIRING_STORAGE_KEY,
  permissionPatternForOrigin,
  type MemexBackendProfile,
} from "./profiles";
import type { BackendProfileHttpServiceInterface } from "../services/types";
import { attempt } from "./attempt";
import { SERVER_NOT_IN_LIST, nameServerNotInList } from "./server-error";
import {
  readExtensionStorage,
  withStorageLock,
  writeExtensionStorage,
} from "./extension-storage";
import {
  loadBackendProfileStore,
  withBackendProfileStoreLock,
} from "./extension/backend-profile-store";

const PAIRING_TTL_MS = 5 * 60 * 1000;
const NOT_PENDING =
  "This sign-in page is no longer valid. Select Sign in again on the Memex servers page.";

/** Starts a pairing, which replaces an earlier one, and returns its page. */
export function beginExtensionPairing(
  profileId: string,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    const store = yield* loadBackendProfileStore();
    const profile = store.profiles.find((entry) => entry.id === profileId);
    if (!profile) return yield* Effect.fail(new Error(SERVER_NOT_IN_LIST));
    if (profile.kind !== "self-hosted") {
      return yield* Effect.fail(
        new Error("Select a Memex server that you added, then sign in."),
      );
    }
    const { discovery } = profile;
    const nonce = `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll(
      "-",
      "",
    );
    const now = Date.now();
    const { pending, url } = yield* Effect.try({
      try: () => ({
        pending: memexPendingPairingSchema.parse({
          profileId: profile.id,
          instanceId: discovery.instanceId,
          origin: discovery.publicOrigin,
          nonce,
          createdAt: now,
          expiresAt: now + PAIRING_TTL_MS,
        }),
        url: new URL(discovery.extensionPairingUrl),
      }),
      catch: (error) => error,
    });
    yield* withStorageLock(
      MEMEX_PENDING_PAIRING_STORAGE_KEY,
      writeExtensionStorage(MEMEX_PENDING_PAIRING_STORAGE_KEY, pending),
    );
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("instance", discovery.instanceId);
    return url.toString();
  });
}

/** Whether this request is the newest one and nothing answered it yet. */
function isPairingPending(nonce: string): Effect.Effect<boolean, unknown> {
  return readExtensionStorage(MEMEX_PENDING_PAIRING_STORAGE_KEY).pipe(
    Effect.map((stored) => {
      const pending = memexPendingPairingSchema.safeParse(stored);
      return pending.success && pending.data.nonce === nonce;
    }),
  );
}

function clearPendingPairing(nonce: string): Effect.Effect<void, unknown> {
  return withStorageLock(
    MEMEX_PENDING_PAIRING_STORAGE_KEY,
    Effect.gen(function* () {
      if (!(yield* isPairingPending(nonce))) return;
      yield* attempt(() =>
        chrome.storage.local.remove(MEMEX_PENDING_PAIRING_STORAGE_KEY),
      );
    }),
  );
}

function failWhenAborted(signal: AbortSignal): Effect.Effect<never, Error> {
  return Effect.callback((resume) => {
    const abort = () => resume(Effect.fail(new Error(NOT_PENDING)));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
}

/** The request that this message answers, or an error that refuses it. */
function readPairingRequest(
  message: unknown,
  sender: chrome.runtime.MessageSender,
) {
  return Effect.gen(function* () {
    if (
      sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 ||
      sender.tab?.id == null
    ) {
      return yield* Effect.fail(
        new Error("Pairing must come from the Memex content bridge"),
      );
    }
    const payload = yield* Effect.try({
      try: () => memexExtensionPairingMessageSchema.parse(message),
      catch: (error) => error,
    });
    const stored = yield* readExtensionStorage(
      MEMEX_PENDING_PAIRING_STORAGE_KEY,
    );
    const url = sender.url || sender.tab.url;
    const senderUrl = yield* Effect.try({
      try: () => (url ? new URL(url) : null),
      catch: (error) => error,
    });
    const { data: pending } = memexPendingPairingSchema.safeParse(stored);
    if (
      !pending ||
      pending.expiresAt <= Date.now() ||
      senderUrl?.origin !== pending.origin ||
      payload.instanceId !== pending.instanceId ||
      payload.nonce !== pending.nonce
    ) {
      return yield* Effect.fail(new Error(NOT_PENDING));
    }
    return { payload, pending, senderUrl };
  });
}

/**
 * Signs a profile in with the code that its server's pairing page sends. The
 * message must match the pending request, its origin and its page, and the
 * profile must stay the same until the session is stored. A newer accepted
 * message cancels the exchange of this one.
 */
export function completeExtensionPairing({
  message,
  sender,
  backendProfileHttp,
  getPairingAuth,
  startExchange,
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
  /** Cancels the exchange before this one. */
  startExchange: () => AbortSignal;
}): Effect.Effect<{ status: "success" }, unknown> {
  return Effect.gen(function* () {
    const { payload, pending, senderUrl } = yield* readPairingRequest(
      message,
      sender,
    );
    const hasPermission = yield* attempt(() =>
      chrome.permissions.contains({
        origins: [permissionPatternForOrigin(pending.origin)],
      }),
    );
    if (!hasPermission) {
      return yield* Effect.fail(
        new Error(
          "Memex can no longer access this server. Add the server again.",
        ),
      );
    }
    const store = yield* loadBackendProfileStore();
    const profile = store.profiles.find(
      (entry) => entry.id === pending.profileId,
    );
    if (!profile) {
      return yield* Effect.fail(new Error(nameServerNotInList(pending.origin)));
    }
    const pairingUrl = yield* Effect.try({
      try: () => new URL(profile.discovery.extensionPairingUrl),
      catch: (error) => error,
    });
    if (
      senderUrl.origin !== pairingUrl.origin ||
      senderUrl.pathname.replace(/\/+$/, "") !==
        pairingUrl.pathname.replace(/\/+$/, "")
    ) {
      return yield* Effect.fail(
        new Error("This page is not the sign-in page of the Memex server."),
      );
    }
    // A newer request can arrive during the checks above. This message must not
    // cancel its exchange.
    const signal = yield* withStorageLock(
      MEMEX_PENDING_PAIRING_STORAGE_KEY,
      Effect.gen(function* () {
        if (!(yield* isPairingPending(payload.nonce))) {
          return yield* Effect.fail(new Error(NOT_PENDING));
        }
        return startExchange();
      }),
    );
    const session = yield* Effect.raceFirst(
      backendProfileHttp.exchangePairingCode({
        publicOrigin: profile.discovery.publicOrigin,
        instanceId: payload.instanceId,
        nonce: payload.nonce,
        code: payload.code,
      }),
      failWhenAborted(signal),
    );
    // The lock stays until the session is stored, or a removal in between
    // leaves the session of a removed server behind.
    yield* withBackendProfileStoreLock(
      Effect.gen(function* () {
        const current = yield* loadBackendProfileStore();
        if (
          !current.profiles.some(
            (entry) =>
              entry.id === profile.id &&
              entry.authStorageKey === profile.authStorageKey &&
              entry.discovery.publicOrigin === profile.discovery.publicOrigin,
          )
        ) {
          return yield* Effect.fail(
            new Error(
              "This Memex server changed during the sign-in. Sign in again.",
            ),
          );
        }
        // The newest request wins, also when its exchange ended first.
        if (signal.aborted || !(yield* isPairingPending(payload.nonce))) {
          return yield* Effect.fail(new Error(NOT_PENDING));
        }
        yield* attempt(() =>
          getPairingAuth(profile).restoreSession({
            access_token: session.accessToken,
            refresh_token: session.refreshToken,
          }),
        );
      }),
    );
    yield* clearPendingPairing(payload.nonce);
    return { status: "success" as const };
  });
}
