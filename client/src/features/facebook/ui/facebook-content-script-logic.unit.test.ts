// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.facebook.com/reel/123"}
import { afterEach, expect, it, vi } from "vitest";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { FacebookContentScriptLogic } from "./facebook-content-script-logic";

afterEach(() => {
  document.body.innerHTML = "";
});

function setup() {
  document.body.innerHTML = `
    <main>
      <div id="controls">
        <div role="button" aria-label="Like"></div>
        <div role="button" aria-label="React"></div>
      </div>
      <video></video>
      <div role="button" aria-label="More options"></div>
      <div role="menuitem"><span>Save reel</span></div>
    </main>`;
  // Facebook can stop the click before it reaches the document.
  document
    .querySelector("main")!
    .addEventListener("click", (event) => event.stopPropagation());
  const getSettingsForSettingsRoute = vi
    .fn()
    .mockRejectedValue(new Error("offline"));
  const logic = new FacebookContentScriptLogic({
    window,
    document,
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
    bgModules: {
      settings: { getSettingsForSettingsRoute },
      errorHandling: { events: { emitDetached: vi.fn() } },
    },
  } as unknown as ConstructorParameters<typeof FacebookContentScriptLogic>[0]);
  const click = async (selector: string) => {
    document.querySelector<HTMLElement>(selector)!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { logic, saves: getSettingsForSettingsRoute, click };
}

it("handles a click on Like one time while it runs", async () => {
  const { logic, saves, click } = setup();
  const like = '[aria-label="Like"]';
  await click(like);
  expect(saves).not.toHaveBeenCalled();

  await logic.initialize();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(1);

  await logic.cleanup();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(1);

  await logic.initialize();
  await click(like);
  expect(saves).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("forgets the open menu of a reel at a restart", async () => {
  const { logic, saves, click } = setup();
  const more = '[aria-label="More options"]';
  const save = '[role="menuitem"]';
  await logic.initialize();
  await click(more);
  await click(save);
  expect(saves).toHaveBeenCalledTimes(1);

  await click(more);
  await logic.cleanup();
  await logic.initialize();
  await click(save);
  expect(saves).toHaveBeenCalledTimes(1);
  await logic.cleanup();
});
