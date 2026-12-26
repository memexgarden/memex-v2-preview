import { execFileSync } from "node:child_process";
import path from "node:path";
import { reviewRoot } from "./agent-review-constants.ts";

export function generatedFiles(files: string[]): Set<string> {
  const checked = [...new Set(files)].filter(
    (file) =>
      file.length > 0 &&
      !path.isAbsolute(file) &&
      !file.split("/").includes("..") &&
      !file.includes("\0"),
  );
  if (checked.length === 0) {
    return new Set();
  }
  const attributes = execFileSync(
    "git",
    ["check-attr", "-z", "--stdin", "linguist-generated"],
    {
      cwd: reviewRoot(),
      encoding: "utf8",
      input: checked.join("\0") + "\0",
    },
  ).split("\0");
  const generated = new Set<string>();
  for (let index = 0; index + 2 < attributes.length; index += 3) {
    const file = attributes[index];
    const value = attributes[index + 2];
    if (file !== undefined && (value === "set" || value === "true")) {
      generated.add(file);
    }
  }
  return generated;
}

export function generatedChanges(base: string, head: string): string {
  const files = execFileSync("git", ["diff", "--name-only", "-z", base, head], {
    cwd: reviewRoot(),
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
  return [
    "Do not report findings or notes in generated files, except for a secret or personal data. This applies to all other review rules and earlier issues.",
    "Report a problem with their existence or production in a non-generated file, such as the generator config.",
    "Git marks these changed files with `linguist-generated`:",
    ...[...generatedFiles(files)].map((file) => `- ${JSON.stringify(file)}`),
  ].join("\n");
}
