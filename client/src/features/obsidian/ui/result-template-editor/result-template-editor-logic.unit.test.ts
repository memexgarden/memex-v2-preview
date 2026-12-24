// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { ResultTemplateSettings } from "@app/common/features/result-templates/types";
import { ResultTemplateEditorLogic } from "./result-template-editor-logic";

async function setup() {
  const saves: ResultTemplateSettings[] = [];
  const reply = Promise.withResolvers<void>();
  let closes = 0;
  const logic = new ResultTemplateEditorLogic({
    window,
    initialInputs: {
      initialContentType: "web",
      settings: {},
      showEmbedOption: true,
      onSave: (settings) => {
        saves.push(settings);
        return reply.promise;
      },
      onClose: () => {
        closes += 1;
      },
    },
  });
  await logic.initialize();
  return { logic, saves, reply, closes: () => closes };
}

it("saves and closes one time for two clicks", async () => {
  const { logic, saves, reply, closes } = await setup();
  const clicks = [logic.save(), logic.save()];
  reply.resolve();
  await Promise.all(clicks);

  expect(saves).toHaveLength(1);
  expect(closes()).toBe(1);
  await logic.cleanup();
});

it("gives a failed save to the caller and stays open", async () => {
  const { logic, reply, closes } = await setup();
  const click = logic.save();
  reply.reject(new Error("Not saved"));

  await expect(click).rejects.toThrow("Not saved");
  expect(logic.state.saveState).toBe("error");
  expect(closes()).toBe(0);
  await logic.cleanup();
});

it("gives a save that fails after the editor closed to the caller", async () => {
  const { logic, reply, closes } = await setup();
  const click = logic.save();
  const closed = logic.cleanup();
  reply.reject(new Error("Not saved"));

  await expect(click).rejects.toThrow("Not saved");
  expect(closes()).toBe(0);
  await closed;
});
