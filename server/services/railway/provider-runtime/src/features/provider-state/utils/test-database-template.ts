import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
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
    databaseTemplateFolder: string;
  }
}

/** Gives the test files of one run a folder for the database that they share. */
export default function setup(project: TestProject) {
  const folder = mkdtempSync(join(tmpdir(), "memex-database-template-"));
  project.provide("databaseTemplateFolder", folder);
  return () => rmSync(folder, { recursive: true, force: true });
}

/**
 * An empty database with every migration. The migrations take most of the
 * setup time, so only the first test file of a run applies them.
 */
export async function loadDatabaseTemplate(): Promise<Blob> {
  const file = join(inject("databaseTemplateFolder"), "template");
  if (!existsSync(file)) {
    const template = await createDatabaseTemplate();
    // Test files can do this at the same time. A rename shows only whole files.
    const unfinished = `${file}-${randomUUID()}`;
    await writeFile(unfinished, template.stream());
    await rename(unfinished, file);
  }
  return readDatabaseTemplate(file);
}
