import { expect, it, onTestFinished, vi } from "vitest";
import {
  MEMEX_RUNTIME_CONFIG_GLOBAL,
  type MemexWebRuntimeConfig,
} from "@app/common/features/self-hosting/types";
import type { InstanceFeatureSettings } from "@app/common/features/self-hosting/utils/feature-settings";
import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { AiSearchSetupProps } from "../../types";
import { FeatureSettingsGlobalPlugin } from "../feature-settings-global-plugin";
import { getAiSearchSetupCopy } from "./copy";
import { AiSearchSetupLogic } from "./logic";

const PAID_WITH_CREDITS: InstanceFeatureSettings = {
  editable: true,
  startedAt: 1,
  openRouter: { configured: false, restartRequired: false },
  memexServices: { connected: true },
  signIn: { clientIds: {}, restartRequired: false },
};

/** The host environment that the phone app gives to its web view. */
const PHONE_APP: HostEnvironment = {
  presentation: "touch",
  deviceType: "phone",
  capabilities: {
    nativeShell: true,
    nativeOAuth: true,
    nativePurchases: true,
    nativeRestorePurchases: true,
    nativeShare: true,
    nativeBrowser: true,
  },
};

/** The setup dialog of a server that answers its admin requests as given. */
async function openDialog({
  warning,
  answers = {},
  publicOrigin,
  inPhoneApp = false,
}: Pick<AiSearchSetupProps, "warning"> & {
  answers?: Record<string, () => Response>;
  /** Another server than the page, as in the extension. */
  publicOrigin?: string;
  inPhoneApp?: boolean;
}) {
  const { bgModules, services, uiServices } = await setupSharedReadApp();
  vi.stubGlobal(MEMEX_RUNTIME_CONFIG_GLOBAL, {
    publicOrigin: publicOrigin ?? window.location.origin,
  } as MemexWebRuntimeConfig);
  if (inPhoneApp) {
    Object.assign(window, { __memexHostEnvironment: PHONE_APP });
  }
  vi.stubGlobal("fetch", async (input: string) => {
    const answer = answers[new URL(input).pathname];
    return answer?.() ?? new Response(null, { status: 404 });
  });
  const features = new FeatureSettingsGlobalPlugin({
    services: { adminUpdate: uiServices.adminUpdate, auth: services.auth },
    api: { background: bgModules },
  } as unknown as ConstructorParameters<typeof FeatureSettingsGlobalPlugin>[0]);
  await features.initialize();
  onTestFinished(() => features.cleanup());
  const logic = new AiSearchSetupLogic({
    auth: bgModules.auth,
    adminUpdate: uiServices.adminUpdate,
    errorHandling: bgModules.errorHandling,
    features: features.reader,
    initialInputs: { warning, openRequest: 1, onReady: () => undefined },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return logic;
}

const answerFeatures = (response: () => Response) => ({
  "/api/admin/features": response,
});
const forbidden = answerFeatures(() => new Response(null, { status: 403 }));

it("asks a member for credits, not for a setup, when the credits are used up", async () => {
  const logic = await openDialog({
    warning: "memex_credits_exhausted",
    answers: forbidden,
  });

  await vi.waitFor(() => expect(logic.state.step).toBe("ask-admin"));
  expect(getAiSearchSetupCopy(logic.state)).toEqual({
    title: "No Memex credits left",
    description:
      "Ask an admin of this Memex server to add credits. Until then, searches match text only.",
  });
}, 30_000);

it("still asks a member for a setup when AI search has none", async () => {
  const logic = await openDialog({
    warning: "openrouter_key_missing",
    answers: forbidden,
  });

  await vi.waitFor(() => expect(logic.state.step).toBe("ask-admin"));
  expect(getAiSearchSetupCopy(logic.state).title).toBe(
    "AI search is not set up",
  );
}, 30_000);

it("points to the server for credits when the page is not on it", async () => {
  const logic = await openDialog({
    warning: "memex_credits_exhausted",
    publicOrigin: "https://memex.example.com",
  });

  expect(logic.state.step).toBe("open-instance");
  expect(getAiSearchSetupCopy(logic.state)).toEqual({
    title: "No Memex credits left",
    description:
      "Open Memex on your server and run an AI search there to add credits. Until then, searches match text only.",
  });
}, 30_000);

it("points an admin in the phone app to the server for a balance that is too low", async () => {
  const logic = await openDialog({
    warning: undefined,
    inPhoneApp: true,
    answers: {
      ...answerFeatures(() => Response.json(PAID_WITH_CREDITS)),
      "/api/admin/memex-services": () =>
        Response.json({ balanceMicros: 0, kind: "instance" }),
    },
  });

  await vi.waitFor(() => expect(logic.state.step).toBe("open-instance"));
  expect(getAiSearchSetupCopy(logic.state).title).toBe("No Memex credits left");
}, 30_000);

it("keeps the credits as the reason when the settings of the server do not load", async () => {
  const logic = await openDialog({
    warning: "memex_credits_exhausted",
    answers: answerFeatures(() => new Response(null, { status: 500 })),
  });

  await vi.waitFor(() => expect(logic.state.error).not.toBeNull());
  expect(getAiSearchSetupCopy(logic.state)).toEqual({
    title: "No Memex credits left",
    description: "Until someone adds credits, searches match text only.",
  });
}, 30_000);
