import { readFileSync } from "node:fs";
import path from "node:path";

const THEME_FILES = ["coss.css", "template.css", "project.css", "theme.css"];
const CSS_TOKENS =
  /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@theme(?=[\s{])[^{};]*\{|[{}]|(?<![\w-])--spacing-([\w*-]+)\s*:\s*([^;{}]+)(?:;|(?=\}))/g;

export function themeSpacing(workspace: string): Set<string> {
  const names = new Set<string>();
  for (const filename of THEME_FILES) {
    let css: string;
    try {
      css = readFileSync(
        path.join(workspace, "src/features/core/ui", filename),
        "utf8",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      throw error;
    }
    let depth = 0;
    let themeDepth: number | null = null;
    for (const match of css.matchAll(CSS_TOKENS)) {
      const [token, name, value] = match;
      if (token.startsWith("@theme")) {
        depth++;
        themeDepth = depth;
      } else if (token === "{") {
        depth++;
      } else if (token === "}") {
        if (depth === themeDepth) {
          themeDepth = null;
        }
        depth--;
      } else if (name && depth === themeDepth) {
        if (value?.replace(/\/\*[\s\S]*?\*\//g, "").trim() === "initial") {
          if (name === "*") {
            names.clear();
          } else {
            names.delete(name);
          }
        } else if (/^[\w-]+$/.test(name) && /[a-zA-Z_]/.test(name)) {
          names.add(name);
        }
      }
    }
  }
  return names;
}
