// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { PostTagPickerBridgeLogic } from "./post-tag-picker-bridge-logic";

const POST_URL = "https://www.linkedin.com/feed/update/urn:li:activity:1";
const TAG = { id: "tag-1" } as TagEntity;

async function setup() {
  const write = Promise.withResolvers<unknown>();
  const saveContentEntity = vi.fn(() => write.promise);
  const logError = vi.fn();
  const events = new EventEmitter<ExtUIEvent>();
  const errors: ExtUIEvent[] = [];
  events.listen((event) => {
    if (event.type === "showError") errors.push(event);
  });
  const logic = new PostTagPickerBridgeLogic({
    storage: {},
    services: { logger: { error: logError } },
    api: { background: { pageInteractions: { saveContentEntity } } },
    initialInputs: { events, now: () => 1, overlayHost: null },
  } as never);
  await logic.initialize();
  const pill = document.createElement("span");
  pill.dataset.linkedinPostUrl = POST_URL;
  document.body.append(pill);
  onTestFinished(async () => {
    pill.remove();
    await logic.cleanup();
  });
  await events.emit({
    type: "linkedinPostTagPickerRequested",
    postUrl: POST_URL,
    targetElement: pill,
  });
  return { logic, write, saveContentEntity, logError, errors, pill };
}

it("saves the post with the tag and closes the picker", async () => {
  const { logic, write, saveContentEntity, errors, pill } = await setup();
  const save = logic.selectTag(TAG);
  await logic.selectTag(TAG);
  expect(pill.textContent).toBe("Saving...");
  expect(logic.state.savingTagId).toBe("tag-1");

  write.resolve({ ok: true });
  await save;
  expect(saveContentEntity).toHaveBeenCalledExactlyOnceWith({
    data: { url: POST_URL },
    tag_ids: ["tag-1"],
    responseMode: "receipt",
  });
  expect(pill.textContent).toBe("Tagged");
  expect(logic.state.request).toBeNull();
  expect(errors).toEqual([]);
});

it("keeps the picker open after a failed save", async () => {
  const { logic, write, logError, errors, pill } = await setup();
  const save = logic.selectTag(TAG);
  write.reject(new Error("offline"));
  await save;
  expect(pill.textContent).toBe("Add tags");
  expect(logic.state.savingTagId).toBeNull();
  expect(logic.state.request).not.toBeNull();
  expect(errors).toHaveLength(1);
  expect(logError).toHaveBeenCalledTimes(1);
});

it("reports a save once that fails after the picker leaves the page", async () => {
  const { logic, write, logError, errors, pill } = await setup();
  const save = logic.selectTag(TAG);
  await logic.cleanup();
  const error = new Error("offline");
  write.reject(error);
  await save;
  expect(errors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Error saving LinkedIn post with tag: offline",
    },
  ]);
  expect(logError.mock.calls).toEqual([
    ["Memex: Failed to save LinkedIn post with tag", { error }],
  ]);
  expect(pill.textContent).toBe("Add tags");
});
