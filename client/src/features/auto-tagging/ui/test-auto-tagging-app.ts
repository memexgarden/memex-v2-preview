import { onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { AutoTaggingManagerLogic } from "./auto-tagging-manager-logic";

type ManagerDeps = ConstructorParameters<typeof AutoTaggingManagerLogic>[0];

export const RULES_TABLE = "user_auto_tagging_rules";

/** The app with its real rule Storage and database, and two tags. */
export async function setupAutoTaggingApp() {
  const app = await setupSharedReadApp();
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, 'Birds'), ($1, 'Nests') returning id",
    [app.firstUser.id],
  );
  const [birds, nests] = rows.map(({ id }) => id);
  const insertRule = async () => {
    const inserted = await app.sql.query<{ id: string }>(
      `insert into public.${RULES_TABLE} (user_id, tag_id, add_tag_ids, enabled, text_queries) values ($1, $2, array[$2]::uuid[], true, array['owl']) returning id`,
      [app.firstUser.id, birds],
    );
    return inserted.rows[0].id;
  };
  const storedRules = async () => {
    const stored = await app.sql.query<{
      id: string;
      add_tag_ids: string[];
      enabled: boolean;
      ai_prompt: string | null;
    }>(
      `select id, add_tag_ids, enabled, ai_prompt from public.${RULES_TABLE} where user_id = $1`,
      [app.firstUser.id],
    );
    return stored.rows;
  };
  const plugin = app.globalLogic.plugins.autoTagging;
  return { ...app, plugin, birds, nests, insertRule, storedRules };
}

export async function setupManagerApp({ isAddRuleOfTag = false } = {}) {
  const app = await setupAutoTaggingApp();
  const logic = new AutoTaggingManagerLogic({
    globalLogic: app.globalLogic,
    bgModules: app.modules,
    services: app.services,
    browserWindow: window,
    initialInputs: {
      isOpen: true,
      onClose: vi.fn(),
      uiCapabilities: {},
      initialAddTagId: isAddRuleOfTag ? app.birds : undefined,
    },
  } as unknown as ManagerDeps);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return { ...app, logic };
}
