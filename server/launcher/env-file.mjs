/* global process */
import { randomUUID } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { waitForTurn } from "./operations-lock.mjs";

const isMissing = (error) => error?.code === "ENOENT";

/** The old file stays when a step fails. */
export async function replaceFile(filePath, content, owner) {
  // A fresh exclusive name cannot follow a link planted in the folder.
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(content);
      // By name, root could give away the target of a planted link.
      if (owner) await file.chown(owner.uid, owner.gid);
    } finally {
      await file.close();
    }
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * The server, the runner and an update change the same env file. Each one takes
 * this lock before it reads the file. Gives the function that ends the turn.
 */
export function waitForEnvFile({ filePath, log, signal }) {
  return waitForTurn({
    lockPath: `${filePath}.lock`,
    log,
    signal,
    // A turn covers one read and one write. A killed process keeps it for 30 s.
    waitIntervalMs: 50,
    waitLimitMs: 60_000,
  });
}

/** Call it only during a turn. */
export async function replaceEnvFile(filePath, content) {
  // An update runs as root, and the server must still read the file.
  const isRoot = process.getuid?.() === 0;
  const owner = isRoot
    ? await stat(filePath).catch((error) => {
        if (isMissing(error)) return undefined;
        throw error;
      })
    : undefined;
  await replaceFile(filePath, content, owner);
}

/** Gives the new text. `change` must be quick, because others wait for it. */
export async function changeEnvFile({ envPath, log }, change) {
  await mkdir(path.dirname(envPath), { recursive: true });
  // A rename would replace a link and leave the real file as it was.
  const filePath = await realpath(envPath).catch((error) => {
    if (isMissing(error)) return envPath;
    throw error;
  });
  const endTurn = await waitForEnvFile({ filePath, log });
  try {
    const source = await readFile(filePath, "utf8").catch((error) => {
      if (isMissing(error)) return "";
      throw error;
    });
    const changed = change(source);
    await replaceEnvFile(filePath, changed);
    return changed;
  } finally {
    await endTurn();
  }
}
