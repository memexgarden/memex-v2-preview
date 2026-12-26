import { mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject } from "vitest";
import type { TestProject } from "vitest/node";
import {
  createDatabaseTemplate,
  readDatabaseTemplate,
} from "../../../../../../../../testing/e2e/pglite/database";

declare module "vitest" {
  export interface ProvidedContext {
    databaseTemplateFile: string;
  }
}

/**
 * The migrations take most of the setup time of a test database. This runs
 * before the test files, which run at the same time and would each apply them.
 */
export default async function setup(project: TestProject) {
  const folder = mkdtempSync(join(tmpdir(), "memex-database-template-"));
  const file = join(folder, "template");
  const removeFolder = () => rmSync(folder, { recursive: true, force: true });
  try {
    await writeFile(file, (await createDatabaseTemplate()).stream());
  } catch (error) {
    removeFolder();
    throw error;
  }
  project.provide("databaseTemplateFile", file);
  return removeFolder;
}

export function loadDatabaseTemplate(): Promise<Blob> {
  return readDatabaseTemplate(inject("databaseTemplateFile"));
}
