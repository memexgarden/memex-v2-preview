import { onTestFinished } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TagPickerPreferencesStorage } from "../storage/tag-picker-preferences-storage";
import type { FolderMember } from "../types";
import { TagPickerBackgroundLogic } from "./tag-picker-background-logic";

export const FOLDER_WRITE_REFUSED = "The database refused the write";

interface FolderRow {
  id: string;
  parent_id: string | null;
  members: FolderMember[];
}

/**
 * The first account with a root folder that lists the folders `from` and `to`.
 * `from` lists one tag and the folder `child`. The background, the Storage and
 * the database are real.
 */
export async function setupTagFoldersApp() {
  const app = await setupSharedReadApp();
  const userId = app.first.user.id;
  const [root, from, to, child, tag] = Array.from({ length: 5 }, () =>
    crypto.randomUUID(),
  );
  const { sql } = app;
  await sql.query(
    "insert into public.user_tags (id, user_id, name) values ($1, $2, 'Alpha')",
    [tag, userId],
  );
  const addFolder = (
    id: string,
    name: string,
    parentId: string | null,
    members: FolderMember[],
  ) =>
    sql.query(
      "insert into public.user_folders (id, user_id, name, parent_id, members) values ($1, $2, $3, $4, $5)",
      [id, userId, name, parentId, JSON.stringify(members)],
    );
  await addFolder(root, "root", null, [
    { id: from, type: "folder", position: 1000 },
    { id: to, type: "folder", position: 2000 },
  ]);
  await addFolder(from, "From", root, [
    { id: tag, type: "tag", position: 1000 },
    { id: child, type: "folder", position: 2000 },
  ]);
  await addFolder(to, "To", root, []);
  await addFolder(child, "Child", from, []);

  const folders = async (owner = userId) =>
    (
      await sql.query<FolderRow>(
        "select id, parent_id, members from public.user_folders where user_id = $1",
        [owner],
      )
    ).rows;
  const folder = async (id: string) =>
    (await folders()).find((row) => row.id === id);

  return {
    ...app,
    ids: { root, from, to, child, tag },
    folders,
    folder,
    async placesOf(id: string) {
      return (await folders())
        .filter((row) => row.members.some((member) => member.id === id))
        .map((row) => row.id)
        .sort();
    },
    /** The database refuses one folder write: 1 is the next one. */
    async refuseFolderWrite(number: number) {
      const consoleCalls = installExpectedConsoleCallTracker([
        { method: "error", messageIncludes: FOLDER_WRITE_REFUSED },
      ]);
      onTestFinished(() => consoleCalls.restore());
      await sql.exec(`
        create sequence public.test_folder_writes;
        create function public.test_refuse_folder_write() returns trigger
          language plpgsql security definer as $$
          begin
            if nextval('public.test_folder_writes') = ${number} then
              raise exception '${FOLDER_WRITE_REFUSED}';
            end if;
            return null;
          end $$;
        create trigger test_refuse_folder_write
          before insert or update or delete on public.user_folders
          for each statement execute function public.test_refuse_folder_write();
      `);
      let accepts = false;
      const acceptFolderWrites = async () => {
        if (accepts) return;
        accepts = true;
        await sql.exec(`
          drop trigger test_refuse_folder_write on public.user_folders;
          drop function public.test_refuse_folder_write();
          drop sequence public.test_folder_writes;
        `);
      };
      onTestFinished(acceptFolderWrites);
      return acceptFolderWrites;
    },
    /** The background of another tab of the same account. Another device has other locks. */
    openTab(folderLocks: Pick<LockManager, "request"> = navigator.locks) {
      const tab = new TagPickerBackgroundLogic({
        services: app.services,
        storage: app.storage,
        webExtAPIs: app.webExtAPIs,
        folderLocks,
        preferencesStorage: new TagPickerPreferencesStorage({
          storage: app.webExtAPIs.storage.local,
        }),
      } as unknown as ConstructorParameters<
        typeof TagPickerBackgroundLogic
      >[0]);
      onTestFinished(() => tab.cleanup());
      return tab.remoteInterface;
    },
  };
}
