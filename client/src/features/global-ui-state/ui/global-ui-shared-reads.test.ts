import { expect, it } from "vitest";
import { setupSharedReadApp } from "./test-fixtures/shared-read-app";

it("keeps the first library read alive during a forced refresh", async () => {
  const { globalLogic, holdNext, sql, first } = await setupSharedReadApp();
  const gate = holdNext("list_library_resources");
  const firstLoad = Promise.allSettled([
    globalLogic.loadLibraryResourcesIntoGlobalCache(),
    globalLogic.plugins.views.loadViewsIntoCache(),
    globalLogic.plugins.tags.loadAllTagsIntoCache(),
  ]);
  await gate.reached;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.user_tags(user_id,name) values ($1,$2) returning id",
    [first.user.id, first.user.email],
  );
  await globalLogic.plugins.tags.loadAllTagsIntoCache({ force: true });
  gate.release();
  const reads = await firstLoad;
  expect(reads.map((r) => r.status)).toEqual([
    "fulfilled",
    "fulfilled",
    "fulfilled",
  ]);
  expect(globalLogic.plugins.tags.state.tagEntities).toHaveProperty(rows[0].id);
});

it("keeps a new sign-in when the previous boot bundle finishes", async () => {
  const { globalLogic, holdNext, secondUser, second, switchTo } =
    await setupSharedReadApp();
  const gate = holdNext("memex_get_current_user_boot_bundle");
  const load = globalLogic.refreshGlobalState();
  await gate.reached;
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  gate.release();
  await load;
  expect(globalLogic.state.user?.id).toBe(secondUser.id);
});

it("ignores a fallback profile when the account changes before its RPC response", async () => {
  const { globalLogic, holdNext, modules, firstUser, second, switchTo } =
    await setupSharedReadApp();
  const bundle = holdNext("memex_get_current_user_boot_bundle");
  const profile = holdNext("memex_get_page_user_profile");
  const load = globalLogic.refreshGlobalState();
  await bundle.reached;
  // A changed session makes the boot bundle unusable and starts a profile read.
  await switchTo(second);
  bundle.release();
  await profile.reached;
  let signedIn = false;
  const unsubscribe = modules.auth.events.listen((event) => {
    if (
      event.type === "authStateChanged" &&
      event.user?.id === second.user.id
    ) {
      globalLogic.acceptAuthenticatedUser(firstUser);
      signedIn = true;
    }
  });
  profile.release();
  await load;
  unsubscribe();
  expect(signedIn).toBe(true);
  expect(globalLogic.state.user?.id).toBe(firstUser.id);
});

it("keeps an invalidated key out of a late profile batch", async () => {
  const { globalLogic, holdNext, firstUser, secondUser, cloud, storage } =
    await setupSharedReadApp();
  globalLogic.clearPublicUserProfileCache();
  cloud.setMockResponse("get-user-profiles-by-ids", async () => {
    const profiles = await Promise.all(
      [firstUser, secondUser].map((user) => storage.user.fetchProfile(user.id)),
    );
    return {
      profilesByUserId: Object.fromEntries(
        profiles.map((profile) => [profile!.userId, profile]),
      ),
    };
  });
  const gate = holdNext("user_public_profiles");
  const read = globalLogic.loadPublicUserProfilesByIds([
    firstUser.id,
    secondUser.id,
  ]);
  await gate.reached;
  globalLogic.clearPublicUserProfileCache(firstUser.id);
  gate.release();
  await read;
  expect(globalLogic.state.publicUserProfilesById).not.toHaveProperty(
    firstUser.id,
  );
  expect(globalLogic.state.publicUserProfilesById[secondUser.id]?.userId).toBe(
    secondUser.id,
  );
});

it("releases one profile viewer without cancelling another", async () => {
  const { globalLogic, holdNext, paths, firstUser, sql } =
    await setupSharedReadApp();
  const gate = holdNext("user_public_profiles");
  const viewer = new AbortController();
  const first = globalLogic.hydrateCurrentUserPublicProfile({
    signal: viewer.signal,
  });
  const second = globalLogic.hydrateCurrentUserPublicProfile();
  await gate.reached;
  viewer.abort();
  await expect(first).rejects.toBe(viewer.signal.reason);
  gate.release();
  const { rows } = await sql.query<{ display_name: string }>(
    "select display_name from public.user_public_profiles where user_id=$1",
    [firstUser.id],
  );
  expect((await second)?.name).toBe(rows[0].display_name);
  expect(paths.filter((path) => path === "user_public_profiles")).toHaveLength(
    1,
  );
});

it("ignores a profile failure after invalidation and allows another read", async () => {
  const { globalLogic, holdNext, capturedErrors, firstUser } =
    await setupSharedReadApp();
  const gate = holdNext("user_public_profiles");
  const read = globalLogic.hydrateCurrentUserPublicProfile();
  await gate.reached;
  globalLogic.clearPublicUserProfileCache();
  gate.fail(new Error("Connection closed"));
  await Promise.allSettled([read]);
  expect(globalLogic.state.currentUserPublicProfileLoadState).toBe("pristine");
  expect(capturedErrors).toHaveLength(0);
  expect((await globalLogic.hydrateCurrentUserPublicProfile())?.userId).toBe(
    firstUser.id,
  );
});

it("discards references after an account switch and return", async () => {
  const { globalLogic, holdNext, firstUser, secondUser, sql } =
    await setupSharedReadApp();
  const { rows } = await sql.query<{ id: string }>(
    `insert into public.content_entities(user_id,type) values ($1,'annotation'),($1,'web') returning id`,
    [firstUser.id],
  );
  const [note, page] = rows;
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2),($1,$3)",
    [firstUser.id, note.id, page.id],
  );
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2)",
    [note.id, page.id],
  );
  const gate = holdNext("get_content_entities");
  const read = globalLogic.hydrateAnnotationReferencesIntoCache([note.id]);
  await gate.reached;
  globalLogic.acceptAuthenticatedUser(secondUser);
  globalLogic.acceptAuthenticatedUser(firstUser);
  gate.release();
  await expect(read).rejects.toMatchObject({ name: "AbortError" });
  expect(globalLogic.state.contentEntities).not.toHaveProperty(page.id);
  await globalLogic.hydrateAnnotationReferencesIntoCache([note.id]);
  expect(globalLogic.state.contentEntities).toHaveProperty(page.id);
});

it("releases a library viewer and keeps the shared read for another", async () => {
  const { globalLogic, holdNext, paths } = await setupSharedReadApp();
  const gate = holdNext("list_library_resources");
  const viewer = new AbortController();
  const leaving = globalLogic.loadLibraryResourcesIntoGlobalCache({
    signal: viewer.signal,
  });
  const staying = globalLogic.loadLibraryResourcesIntoGlobalCache();
  await gate.reached;
  viewer.abort();
  await expect(leaving).rejects.toBe(viewer.signal.reason);
  gate.release();
  await staying;
  expect(
    paths.filter((path) => path === "list_library_resources"),
  ).toHaveLength(1);
  expect(globalLogic.plugins.views.state.loadState).toBe("success");
});

it("does not reuse a loaded library for a different account", async () => {
  const { globalLogic, firstUser, secondUser, sql, switchTo, second } =
    await setupSharedReadApp();
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.user_tags(user_id,name) values ($1,$2) returning id",
    [firstUser.id, firstUser.email],
  );
  await globalLogic.loadLibraryResourcesIntoGlobalCache();
  expect(globalLogic.plugins.tags.state.tagEntities).toHaveProperty(rows[0].id);
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  await globalLogic.loadLibraryResourcesIntoGlobalCache();
  expect(globalLogic.plugins.tags.state.tagEntities).not.toHaveProperty(
    rows[0].id,
  );
});

it("loads empty tags and views when the library reports a signed-out session", async () => {
  const { globalLogic, holdNext, capturedErrors } = await setupSharedReadApp();
  const gate = holdNext("list_library_resources");
  const { tags, views } = globalLogic.plugins;
  const messages: string[] = [];
  const stop = globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const reads = Promise.allSettled([
    tags.loadAllTagsIntoCache(),
    views.loadViewsIntoCache(),
  ]);
  await gate.reached;
  gate.fail(new Error("User is not authenticated"));
  expect(await reads).toEqual([
    { status: "fulfilled", value: [] },
    { status: "fulfilled", value: { views: [], tagEntities: [] } },
  ]);
  expect(tags.state).toMatchObject({
    loadState: "success",
    foldersLoadState: "success",
    loadError: null,
    foldersLoadError: null,
  });
  expect(views.state).toMatchObject({ loadState: "success", loadError: null });
  stop();
  expect(messages).toEqual([]);
  expect(capturedErrors).toHaveLength(0);
});

it("releases tag and view requests on sign-out without reporting an interruption", async () => {
  const { globalLogic, holdNext, capturedErrors } = await setupSharedReadApp();
  const gate = holdNext("list_library_resources");
  const reads = Promise.allSettled([
    globalLogic.plugins.tags.loadAllTagsIntoCache(),
    globalLogic.plugins.views.loadViewsIntoCache(),
  ]);
  await gate.reached;
  globalLogic.setCurrentUser(null);
  expect((await reads).every((result) => result.status === "rejected")).toBe(
    true,
  );
  gate.release();
  expect(globalLogic.plugins.tags.state.loadState).toBe("pristine");
  expect(globalLogic.plugins.views.state.loadState).toBe("pristine");
  expect(capturedErrors).toHaveLength(0);
});

it("cancels both producers on cleanup even when a forced refresh is pending", async () => {
  const { globalLogic, holdNext } = await setupSharedReadApp();
  const original = holdNext("list_library_resources");
  const read = Promise.allSettled([
    globalLogic.loadLibraryResourcesIntoGlobalCache(),
  ]);
  await original.reached;
  const refresh = holdNext("list_library_resources");
  const next = Promise.allSettled([
    globalLogic.loadLibraryResourcesIntoGlobalCache({ force: true }),
  ]);
  await refresh.reached;
  await globalLogic.cleanup();
  expect((await read)[0].status).toBe("rejected");
  expect((await next)[0].status).toBe("rejected");
  original.release();
  refresh.release();
});
