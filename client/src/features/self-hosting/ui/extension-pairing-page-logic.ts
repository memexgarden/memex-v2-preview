import { Effect, Result } from "effect";
import type { AuthServiceInterface } from "@app/common/features/auth/services/types";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  MEMEX_EXTENSION_PAIRING_MESSAGE,
  MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX,
  MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
  MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX,
  MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
} from "@app/common/features/self-hosting/utils/pairing";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import { submittedWrite } from "@/features/core/utils/submitted-write";
import type { ExtensionPairingServiceInterface } from "../types";
import { submitInstanceWrite } from "./submit-instance-write";

const RESPONSE_TIMEOUT_MS = 10_000;

type Dependencies = {
  auth: Pick<AuthServiceInterface, "refreshIdToken">;
  extensionPairing: ExtensionPairingServiceInterface;
  bgModules: Pick<ExtUIContextType["bgModules"], "errorHandling">;
  globalLogic: Pick<ExtUIContextType["globalLogic"], "events" | "state">;
};

export class ExtensionPairingPageLogic extends Logic<
  Dependencies,
  { connectState: TaskState; connectError: string | null }
> {
  private readonly request = (() => {
    const runtime = getMemexWebRuntimeConfig();
    const search = new URLSearchParams(window.location.search);
    const nonce = search.get("nonce") ?? "";
    const instanceId = search.get("instance") ?? "";
    return { runtime, nonce, instanceId };
  })();

  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: { connectState: "pristine", connectError: null },
    });
  }

  connect = (): Promise<void> =>
    this.executeTask("connect", () => this.connectEffect());

  /** Rule W: the user connects the extension, so this also finishes after the page closes. */
  private connectEffect(): Effect.Effect<void, unknown> {
    const { signal, deps, request } = this;
    return submittedWrite({
      deps,
      context: "self-hosting:extension-pairing",
      message: "Could not connect the browser extension to this Memex server.",
      isShownInline: () => !signal.aborted,
      write: Effect.gen(function* () {
        const { runtime, nonce, instanceId } = request;
        if (
          !runtime ||
          nonce.length < 32 ||
          instanceId !== runtime.instanceId
        ) {
          return yield* Effect.fail(
            new Error("This pairing link is invalid or expired"),
          );
        }
        const { code } = yield* submitInstanceWrite({
          signIn: Effect.tryPromise({
            try: () => deps.auth.refreshIdToken(),
            catch: (error) => error,
          }),
          write: (session) =>
            deps.extensionPairing.createCode({
              publicOrigin: runtime.publicOrigin,
              extensionId: runtime.extensionId,
              instanceId,
              nonce,
              session,
            }),
        });
        const response = yield* sendPairingRequestToExtension({
          type: MEMEX_EXTENSION_PAIRING_MESSAGE,
          instanceId,
          nonce,
          code,
        });
        if (response?.status !== "success") {
          return yield* Effect.fail(
            new Error(
              response?.message ??
                "The extension did not accept the pairing request",
            ),
          );
        }
      }),
    }).pipe(
      Effect.flatMap((result) =>
        Result.isFailure(result) ? Effect.fail(result.failure) : Effect.void,
      ),
    );
  }
}

type ExtensionResponse = { status?: string; message?: string } | null;

function sendPairingRequestToExtension(message: {
  type: typeof MEMEX_EXTENSION_PAIRING_MESSAGE;
  instanceId: string;
  nonce: string;
  code: string;
}): Effect.Effect<ExtensionResponse, Error> {
  return Effect.callback((resume) => {
    const requestId = crypto.randomUUID();
    const responseElementId =
      MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX + requestId;
    const finish = (result: Effect.Effect<ExtensionResponse, Error>) => {
      window.clearTimeout(timeout);
      window.removeEventListener(
        MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
        handleResponse,
      );
      document.getElementById(responseElementId)?.remove();
      resume(result);
    };
    const handleResponse = () => {
      const element = document.getElementById(responseElementId);
      if (!element) return;
      try {
        finish(
          Effect.succeed(
            JSON.parse(element.textContent ?? "") as ExtensionResponse,
          ),
        );
      } catch {
        finish(
          Effect.fail(new Error("The extension returned an invalid response")),
        );
      }
    };
    const timeout = window.setTimeout(
      () =>
        finish(
          Effect.fail(
            new Error(
              "The Memex extension did not respond. Check that it is installed and enabled.",
            ),
          ),
        ),
      RESPONSE_TIMEOUT_MS,
    );
    window.addEventListener(
      MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
      handleResponse,
    );
    const requestElement = document.createElement("meta");
    requestElement.id =
      MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX + requestId;
    requestElement.textContent = JSON.stringify(message);
    document.documentElement.appendChild(requestElement);
    window.dispatchEvent(new Event(MEMEX_EXTENSION_PAIRING_REQUEST_EVENT));
    window.setTimeout(() => requestElement.remove(), 0);
  });
}
