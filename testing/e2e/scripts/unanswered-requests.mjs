import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * The requests that the fake OpenRouter had no answer for, from the service
 * logs of a namespace. The app can hide such an error, so a test can pass.
 */
export function unansweredRequests(logsDir) {
  if (!existsSync(logsDir)) return [];
  return readdirSync(logsDir)
    .filter((name) => name.endsWith(".log"))
    .flatMap((name) =>
      readFileSync(path.join(logsDir, name), "utf8")
        .split("\n")
        .filter((line) => line.includes("[fake-openrouter]"))
        .map((line) => `${name}: ${line.trim()}`),
    );
}

/** The lines of `after` that `before` does not have, each counted once. */
export function addedLines(before, after) {
  const known = [...before];
  return after.filter((line) => {
    const index = known.indexOf(line);
    if (index !== -1) known.splice(index, 1);
    return index === -1;
  });
}
