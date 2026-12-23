// Finds out whether a class extends Logic or LogicPlugin through a base class
// of another name, such as `class Base extends LogicWithRpc`, where
// LogicWithRpc extends Logic in another file. oxlint gives a rule the tree of
// one file only, so this module reads the text of the files that the imports
// name. It finds nothing for a base class of an outside package or for a call
// such as `extends withRpc(Logic)`.
import { readFileSync, statSync } from "node:fs";
import { resolveImport } from "./paths.ts";

interface SourceFile {
  filename: string;
  text: string;
}

/** The names that a file can extend without a look at another file. */
export const isLogicName = (name: string) =>
  name === "LogicPlugin" || name.endsWith("Logic");

const readSource = (target: string): SourceFile | undefined => {
  // NodeNext imports name the compiled file, `logic.js` for `logic.ts`.
  const base = target.replace(/\.[cm]?jsx?$/, "");
  const filename = [
    target,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ].find((file) => statSync(file, { throwIfNoEntry: false })?.isFile());
  return filename
    ? { filename, text: readFileSync(filename, "utf8") }
    : undefined;
};

/** The text after the type parameters that it starts with. */
const afterTypeParameters = (text: string) => {
  const start = text.search(/\S/);
  if (text[start] !== "<") {
    return text;
  }
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === "<") {
      depth += 1;
    } else if (text[index] === ">" && text[index - 1] !== "=") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(index + 1);
      }
    }
  }
  return "";
};

/** The superclass name, `null` for a class with none, `undefined` when the file has no such class. */
const superclassOf = (text: string, name: string) => {
  const declaration = new RegExp(
    `^[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+${RegExp.escape(name)}(?![\\w$])`,
    "m",
  ).exec(text);
  if (!declaration) {
    return undefined;
  }
  const rest = afterTypeParameters(
    text.slice(declaration.index + declaration[0].length),
  );
  return /^\s*extends\s+([\w$]+)/.exec(rest)?.[1] ?? null;
};

/** The entries of `{ A, B as C }` that give the name, by their first part. */
const listed = (list: string, name: string) =>
  list
    .replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "")
    .split(",")
    .map((entry) => entry.trim().split(/\s+as\s+/))
    .filter(([first, last = first]) => last === name)
    .map(([first = ""]) => first);

/** The local name of `export { Internal as Base }`. */
const exportedLocal = (text: string, name: string) =>
  [...text.matchAll(/^[ \t]*export\s*\{([^{}]*)\}(?!\s*from\b)/gm)]
    .flatMap(([, list = ""]) => listed(list, name))
    .find((local) => local !== name);

/** Where the imports and re-exports of the file can take a name from. */
const originsOf = (text: string, name: string) => {
  const origins: { source: string; imported: string }[] = [];
  for (const [, first, list, source = ""] of text.matchAll(
    /^[ \t]*(?:import|export)\s+(\*|[\w$]+)?\s*,?\s*(?:\{([^{}]*)\})?\s*from\s*["']([^"']+)["']/gm,
  )) {
    if (first === "*") {
      origins.push({ source, imported: name });
    } else if (first === name) {
      origins.push({ source, imported: "default" });
    }
    for (const imported of listed(list ?? "", name)) {
      origins.push({ source, imported });
    }
  }
  return origins;
};

const defaultName = (text: string) =>
  /^export\s+default\s+(?:abstract\s+)?(?:class\s+)?([\w$]+)/m.exec(text)?.[1];

const known = new Map<string, boolean>();

const importsLogic = (file: SourceFile, name: string): boolean =>
  originsOf(file.text, name).some(({ source, imported }) => {
    if (isLogicName(imported)) {
      return true;
    }
    const target = resolveImport(file.filename, source);
    const key = `${target}#${imported}`;
    if (target && !known.has(key)) {
      // Stops at files that import each other.
      known.set(key, false);
      const origin = readSource(target);
      const original =
        origin &&
        (imported === "default"
          ? defaultName(origin.text)
          : (exportedLocal(origin.text, imported) ?? imported));
      known.set(
        key,
        origin !== undefined &&
          original !== undefined &&
          isLogicClassName(origin, original),
      );
    }
    return known.get(key) ?? false;
  });

/** Whether a name in the file is Logic, LogicPlugin, or a class that extends one of them. */
export const isLogicClassName = (
  file: SourceFile,
  name: string,
  seen: string[] = [],
): boolean => {
  if (isLogicName(name)) {
    return true;
  }
  const base = superclassOf(file.text, name);
  if (base === undefined) {
    return importsLogic(file, name);
  }
  return (
    base !== null &&
    !seen.includes(base) &&
    isLogicClassName(file, base, [...seen, name])
  );
};

/** Whether a file, named by its path without or with the extension, declares the class as abstract. */
export const declaresAbstractClass = (target: string, name: string) =>
  new RegExp(
    `^[ \\t]*(?:export\\s+)?(?:default\\s+)?abstract\\s+class\\s+${RegExp.escape(name)}(?![\\w$])`,
    "m",
  ).test(
    // A comment can show a declaration that the file does not have.
    (readSource(target)?.text ?? "").replace(/\/\*[\s\S]*?\*\//g, ""),
  );
