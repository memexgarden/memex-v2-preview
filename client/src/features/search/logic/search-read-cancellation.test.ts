import { expect, it, vi } from "vitest";
import {
  buildSavedPage,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";

/** The first request of the notes and the first request of the tags. */
const NOTES_READ = "get_current_user_page_annotations_grouped";
const TAGS_READ = "get_accessible_content_entity_tags";
const SHARED_READ = "get_non_private_content_entities_by_ids";

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

async function setupSavedNote() {
  const app = await setupSharedReadApp();
  const { page, note, externalId } = await seedOwnNote(app);
  return { ...app, note, page: buildSavedPage(page, externalId) };
}

it("reads no tags after the related content is cancelled during the notes", async () => {
  const { bgModules, paths, holdNext, page, note } = await setupSavedNote();
  const input = { results: [page], includeNotes: true, includeTags: true };
  const related =
    await bgModules.search.enrichSearchResultsRelatedContent(input);
  expect(related.noteEntitiesByResultId[page.id].map(({ id }) => id)).toEqual([
    note,
  ]);
  expect(paths).toContain(TAGS_READ);
  paths.length = 0;

  const notes = holdNext(NOTES_READ);
  const caller = new AbortController();
  const read = bgModules.search.enrichSearchResultsRelatedContent(input, {
    signal: caller.signal,
  });
  await notes.reached;
  caller.abort();
  notes.release();

  await expect(read).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  expect(paths).not.toContain(TAGS_READ);
}, 30_000);

it("reads no shared pages after their caller cancels during the account lookup", async () => {
  const { bgModules, services, paths, page } = await setupSavedNote();
  const input = { ids: [page.id] };
  await bgModules.search.getNonPrivateContentEntitiesByIds(input);
  expect(paths).toContain(SHARED_READ);
  paths.length = 0;

  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { getCurrentUser } = services.auth;
  vi.spyOn(services.auth, "getCurrentUser").mockImplementation(async () => {
    started.resolve();
    await release.promise;
    return getCurrentUser();
  });
  const caller = new AbortController();
  const read = withRpcSignal(
    bgModules.search,
    caller.signal,
  ).getNonPrivateContentEntitiesByIds(input);
  await started.promise;
  caller.abort();
  release.resolve();

  await expect(read).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  expect(paths).not.toContain(SHARED_READ);
}, 30_000);
