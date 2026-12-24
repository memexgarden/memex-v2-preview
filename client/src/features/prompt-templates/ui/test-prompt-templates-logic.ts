import { onTestFinished, vi } from "vitest";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import { PromptTemplatesLogic } from "./prompt-templates-logic";

type LogicDeps = ConstructorParameters<typeof PromptTemplatesLogic>[0];
type SaveResult = "saved" | "sync-failed";

export function template(
  id: string,
  orderPos: number,
  extra: Partial<PromptTemplate> = {},
): PromptTemplate {
  return {
    id,
    collectionId: "aiChat",
    title: `Title ${id}`,
    promptText: `Text ${id}`,
    icon: "🧠",
    orderPos,
    model: null,
    ...extra,
  } as PromptTemplate;
}

/** Three templates that the storage gives in the wrong order. */
export const STORED = [
  template("c", 3000),
  template("a", 1000),
  template("b", 2000),
];

export async function setupTemplates(
  options: {
    stored?: PromptTemplate[] | null;
    inputs?: Record<string, unknown>;
  } = {},
) {
  const stored = options.stored === undefined ? STORED : options.stored;
  const promptTemplates = {
    getPromptTemplates: vi.fn(async () => stored),
    syncPromptTemplates: vi.fn(async () => stored ?? []),
    savePromptTemplate: vi.fn(
      async (_templates: PromptTemplate[]): Promise<SaveResult> => "saved",
    ),
    deletePromptTemplate: vi.fn(
      async (_id: string): Promise<SaveResult> => "saved",
    ),
  };
  const captureError = vi.fn();
  const logic = new PromptTemplatesLogic({
    globalLogic: {
      state: { user: { id: "user" } },
      plugins: { settings: { state: { settings: null } } },
    },
    bgModules: {
      promptTemplates,
      errorHandling: { events: { emitDetached: captureError } },
    },
    services: {},
    storage: {},
    initialInputs: options.inputs ?? {},
  } as unknown as LogicDeps);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() => {
    if (logic.state.templatesSyncState === "running") throw new Error("syncs");
  });
  return { logic, promptTemplates, captureError };
}

export function ids(templates: PromptTemplate[]): string[] {
  return templates.map(({ id }) => id);
}

/** The contexts of the reported errors, in their order. */
export function reportedContexts(
  captureError: ReturnType<typeof vi.fn>,
): string[] {
  return captureError.mock.calls.map(([event]) => event.options.context);
}
