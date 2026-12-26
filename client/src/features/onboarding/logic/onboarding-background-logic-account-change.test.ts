import { expect, it } from "vitest";
import {
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { settled, startedPath } from "./test-onboarding-background-logic";

async function openTutorial() {
  const app = await setupSharedReadApp();
  const { sql, firstUser, secondUser } = app;
  const path = startedPath(["linkedin"]);
  await sql.query(
    "update public.user_profiles set onboarding_path = $1::jsonb where id = any($2)",
    [JSON.stringify(path), [firstUser.id, secondUser.id]],
  );
  // The first account saved a LinkedIn post after its tutorial started.
  const { page } = await seedOwnNote(app);
  await sql.query(
    "update public.content_entities set type = 'linkedin' where id = $1",
    [page],
  );
  app.storage.user.clearUserCache();
  return {
    ...app,
    path,
    storedPath: async (userId: string) => {
      const { rows } = await sql.query<{ onboarding_path: OnboardingPathDoc }>(
        "select onboarding_path from public.user_profiles where id = $1",
        [userId],
      );
      return rows[0].onboarding_path;
    },
  };
}

it("completes the save step of the account that saved the post", async () => {
  const app = await openTutorial();

  const path = await app.bgModules.onboarding.getCurrentOnboardingPath();

  expect(path?.progress["save-content-linkedin"]).toBeDefined();
  expect(await app.storedPath(app.firstUser.id)).toEqual(path);
  expect(await app.storedPath(app.secondUser.id)).toEqual(app.path);
}, 30000);

it("does not complete the save step of the next account", async () => {
  const app = await openTutorial();
  const savedContent = app.holdNext("get_content_entities");
  const read = app.bgModules.onboarding.getCurrentOnboardingPath();
  await savedContent.reached;

  await app.switchTo(app.second);
  savedContent.release();
  await read;

  expect(await app.storedPath(app.secondUser.id)).toEqual(app.path);
  expect(await app.storedPath(app.firstUser.id)).toEqual(app.path);
}, 30000);

it("does not credit the next account for a queued content save", async () => {
  const app = await openTutorial();
  const { onboarding } = app.bgModules;
  const read = app.holdNext("user_profiles");
  const first = onboarding.completeSubsteps({ substepIds: ["search-terms"] });
  await read.reached;
  const write = app.holdNext("user_profiles");
  read.release();
  await write.reached;

  const queued = onboarding.trackContentSaved({ contentType: "linkedin" });
  await settled();
  await app.switchTo(app.second);
  write.release();
  const [saved, result] = await Promise.all([first, queued]);

  expect(await app.storedPath(app.secondUser.id)).toEqual(app.path);
  expect(saved?.progress["search-terms"]).toBeDefined();
  expect(await app.storedPath(app.firstUser.id)).toEqual(saved);
  expect(result).toBeNull();
}, 30000);

it("ignores a substep sent by a page that still shows the previous account", async () => {
  const app = await openTutorial();
  await app.switchTo(app.second);

  const result = await app.bgModules.onboarding.completeSubsteps({
    substepIds: ["search-terms"],
    expectedUserId: app.firstUser.id,
  });

  expect(await app.storedPath(app.secondUser.id)).toEqual(app.path);
  expect(await app.storedPath(app.firstUser.id)).toEqual(app.path);
  expect(result).toBeNull();
}, 30000);
