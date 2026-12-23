// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.instagram.com/"}
import { afterEach, expect, it } from "vitest";
import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import { InstagramContentScriptLogic } from "./instagram-content-script-logic";

afterEach(() => {
  document.body.innerHTML = "";
});

it("emits an interaction for each Like click while it runs", async () => {
  document.body.innerHTML = `
    <article>
      <a href="https://www.instagram.com/p/ABC123/">Post</a>
      <button><svg aria-label="Like"></svg></button>
    </article>`;
  // Instagram can stop the click before it reaches the document.
  document
    .querySelector("article")!
    .addEventListener("click", (event) => event.stopPropagation());
  const clickLike = () => document.querySelector("button")!.click();
  const logic = new InstagramContentScriptLogic({
    document,
  } as ContentScriptServicesDeps);
  const saved: unknown[] = [];
  const listen = () =>
    logic.events.listen(({ interaction }) => {
      saved.push(interaction);
    });
  listen();
  const like = {
    saveType: "like",
    url: "https://www.instagram.com/p/ABC123/",
  };

  clickLike();
  expect(saved).toEqual([]);

  await logic.initialize();
  clickLike();
  expect(saved).toEqual([like]);

  const stopped = logic.cleanup();
  clickLike();
  await stopped;
  clickLike();
  expect(saved).toEqual([like]);

  // A stop removes the listeners of the events, so the owner listens again.
  listen();
  await logic.initialize();
  clickLike();
  expect(saved).toEqual([like, like]);
  await logic.cleanup();
});
