import { writeFile } from "node:fs/promises";
import { createDatabaseTemplate } from "./database.ts";

// The migrations need much memory, which only the end of a process gives back.
const template = await createDatabaseTemplate();
await writeFile(process.argv[2], await template.bytes());
