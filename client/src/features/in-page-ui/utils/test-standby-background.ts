import { onTestFinished, vi } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { UserSettings } from "@app/common/features/users/types";
import { createInPageStandbyBackground } from "@/features/core/live/create-in-page-standby-background";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  configure,
  disposeBackendProfileRuntime,
} from "@/features/self-hosting/utils/extension/test-backend-profile-runtime";
import { backfillSettings } from "@/features/settings/utils/settings-backfill";

/**
 * The background of the standby on the real background modules, their Storage
 * and the test database, with a signed-in account that has no pages.
 */
export async function setupStandbyBackground() {
  // The servers of the extension are read from its browser storage.
  vi.stubEnv("VITE_MEMEX_PUBLISHABLE_KEY", "mx_publishable_cloud");
  configure();
  onTestFinished(disposeBackendProfileRuntime);
  const app = await setupSharedReadApp();
  vi.stubGlobal("chrome", app.webExtAPIs);
  const { firstUser, modules, services, sql } = app;
  const logic = createInPageStandbyBackground({ services }, modules);
  const { auth } = services;
  const { getCurrentUser } = auth;

  return {
    ...app,
    userId: firstUser.id,
    inPageStandby: logic,
    standby: logic.remoteInterface,
    async changeInPageUi(
      id: UserSettings["inpageUi"][number]["id"],
      change: object,
    ) {
      const settings = backfillSettings(undefined);
      const inpageUi = settings.inpageUi.map((item) =>
        item.id === id ? { ...item, ...change } : item,
      ) as UserSettings["inpageUi"];
      await modules.settings.updateSettings({ ...settings, inpageUi });
    },
    /** Saves the page for the account, with one note of the account. */
    async savePage(url: string) {
      const {
        rows: [page, note],
      } = await sql.query<{ id: string }>(
        "insert into public.content_entities (user_id, type, external_id, metadata) values (null, 'web', $1, jsonb_build_object('url', $1::text)), ($2, 'annotation', null, '{\"content\":{\"type\":\"doc\",\"content\":[]}}') returning id",
        [getContentIdForUrl(url), firstUser.id],
      );
      await sql.query(
        "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web'), ($1, $3, 'annotation')",
        [firstUser.id, page.id, note.id],
      );
      await sql.query(
        "insert into public.content_entities_relationships (source_id, target_id) values ($1, $2)",
        [note.id, page.id],
      );
      return page.id;
    },
    /** The auth server ended the session, and the background tells the tabs. */
    async signOut() {
      auth.getCurrentUser = async () => null;
      await modules.auth.events.emit({
        type: "authStateChanged",
        user: null,
        hasAuthSession: false,
      });
    },
    async signIn() {
      auth.getCurrentUser = getCurrentUser;
      await modules.auth.events.emit({
        type: "authStateChanged",
        user: firstUser,
        hasAuthSession: true,
      });
    },
  };
}
