import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { expect, it, vi } from "vitest";
import { InstagramInteractionLogic } from "./instagram-interaction-logic";

const LIKE = {
  url: "https://www.instagram.com/p/memex/",
  saveType: "like",
} as const;

function setup({
  readSettings = async () => null,
  save = async () => ({ id: "row-1" }),
}: {
  readSettings?: () => Promise<unknown>;
  save?: () => Promise<unknown>;
} = {}) {
  const shown: unknown[] = [];
  const reported: unknown[] = [];
  const saveContentEntity = vi.fn(save);
  const logic = new InstagramInteractionLogic({
    bgModules: {
      settings: { getSettingsForSettingsRoute: readSettings },
      pageInteractions: { saveContentEntity },
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof InstagramInteractionLogic>[0]);
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    shown.push("status" in event ? event.status : event.type);
  });
  logic.attachEvents(events);
  return { logic, shown, reported, saveContentEntity };
}

const report = (error: Error) => ({
  type: "captureError",
  error,
  options: { context: "save-instagram-via-interaction", errorClass: "red" },
});

it("saves a liked post one time and shows the result", async () => {
  const { logic, shown, reported, saveContentEntity } = setup();

  await logic.saveInstagramViaInteraction(LIKE);

  expect(saveContentEntity.mock.calls).toEqual([[{ data: { url: LIKE.url } }]]);
  expect(shown).toEqual(["saving", "success"]);
  expect(reported).toEqual([]);
});

it("saves nothing for a save type that the user turned off", async () => {
  const { logic, shown, saveContentEntity } = setup({
    readSettings: async () => ({
      instagramIntegration: { config: { enabledSaveTypes: ["bookmark"] } },
    }),
  });

  await logic.saveInstagramViaInteraction(LIKE);

  expect(saveContentEntity).not.toHaveBeenCalled();
  expect(shown).toEqual([]);
});

it("reports a save once that fails after the stop", async () => {
  const save = Promise.withResolvers<unknown>();
  const { logic, shown, reported } = setup({ save: () => save.promise });
  await logic.initialize();
  const saving = logic.saveInstagramViaInteraction(LIKE);
  await vi.waitFor(() => expect(shown).toEqual(["saving"]));
  await logic.cleanup();
  const error = new Error("offline");

  save.reject(error);

  await expect(saving).rejects.toBe(error);
  expect(shown).toEqual(["saving", "error", "showError"]);
  expect(reported).toEqual([report(error)]);
});

it("reports a save that cannot read the settings", async () => {
  const error = new Error("no settings");
  const { logic, reported, saveContentEntity } = setup({
    readSettings: async () => {
      throw error;
    },
  });

  await expect(logic.saveInstagramViaInteraction(LIKE)).rejects.toBe(error);

  expect(saveContentEntity).not.toHaveBeenCalled();
  expect(reported).toEqual([report(error)]);
});
