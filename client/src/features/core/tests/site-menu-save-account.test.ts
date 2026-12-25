import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServices } from "@/features/core/live/services/content-script";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TIKTOK_MENU } from "./test-site-pages";

runOnTestServer();

const LINKEDIN_POST = encodeURIComponent("urn:li:activity:7300000000000000001");

const SITES = [
  {
    site: "TikTok",
    script: "tiktok",
    url: "https://www.tiktok.com/foryou",
    html: TIKTOK_MENU,
    button: ".memex-tiktok-save-menu-item",
  },
  {
    site: "arXiv",
    script: "arxiv",
    url: "https://arxiv.org/abs/2401.00001",
    html: '<ul><li><a class="abs-button download-pdf" href="/pdf/2401.00001">View PDF</a></li></ul>',
    button: ".memex-arxiv-save-button",
  },
  {
    site: "LinkedIn",
    script: "linkedin",
    url: "https://www.linkedin.com/feed/",
    html: `<div>
      <div role="menuitem"><svg></svg><div><p>Save</p></div></div>
      <a role="menuitem" href="/preload/embed-modal/?targetUrn=${LINKEDIN_POST}"><svg></svg><div><p>Embed this post</p></div></a>
    </div>`,
    button: ".memex-linkedin-save-post-menu-item",
  },
] as const;

it.each(SITES)(
  "does not save from $site for an account that signs in after the click",
  async ({ script, url, html, button }) => {
    const app = await setupSharedReadApp();
    const server = watchCloudCalls(app);
    const page = window as unknown as TestWindow;
    page.happyDOM.setURL(url);
    for (const name of [
      "Element",
      "HTMLElement",
      "HTMLAnchorElement",
      "MutationObserver",
      "MouseEvent",
      "DOMParser",
      "SVGElement",
      "SVGSVGElement",
    ] as const)
      vi.stubGlobal(name, page[name]);
    document.body.innerHTML = html;
    const { pageInteractions } = app.bgModules;
    const arrived = Promise.withResolvers<void>();
    // The account changes while the save is on its way to the background.
    const saveContentEntity = async (params: never) => {
      await app.switchTo(app.second);
      arrived.resolve();
      return pageInteractions.saveContentEntity(params);
    };
    const services = setupContentScriptServices({
      webExtAPIs: app.webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules: {
        auth: app.bgModules.auth,
        errorHandling: app.bgModules.errorHandling,
        pageInteractions: { saveContentEntity },
      } as unknown as typeof app.bgModules,
    });
    services.logger.error = () => {};
    const logic = services[script]!;
    if ("attachEvents" in logic)
      logic.attachEvents(new EventEmitter<ExtUIEvent>());
    await logic.initialize();
    onTestFinished(() => logic.cleanup());

    document.querySelector<HTMLElement>(button)!.click();
    await arrived.promise;

    await vi.waitFor(
      async () =>
        expect(
          app.capturedErrors.length > 0 ||
            (await server.saved(app.second.user.id)).length > 0,
        ).toBe(true),
      { timeout: 15_000 },
    );
    expect(await server.saved(app.second.user.id)).toEqual([]);
    expect(server.calls).toEqual([]);
    expect(app.capturedErrors).toMatchObject([
      {
        error: {
          message:
            "Your account changed. Check which account is signed in, then try again.",
        },
      },
    ]);
  },
  40_000,
);
