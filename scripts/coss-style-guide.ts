import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isProjectPath, readVersionFile } from "./template-files.ts";

// The style guide is generated from the coss parts and coss.css, so that it
// stays equal to the installed coss version. check:style-guide fails when a
// coss update changes a part and nobody wrote the guide again.

export const styleGuidePath = "docs/agents/ui-style-guide.md";

type Category = { name: string; test: (utility: string) => boolean };

const categories: Category[] = [
  { name: "Surface", test: (u) => u.startsWith("bg-") },
  {
    name: "Text",
    test: (u) =>
      /^text-(xs|sm|base|lg|xl|\dxl)(\/|$)/.test(u) ||
      /^(font-(normal|medium|semibold|bold)|leading-|tracking-)/.test(u),
  },
  {
    name: "Text color",
    test: (u) =>
      u.startsWith("text-") &&
      !/^text-(xs|sm|base|lg|xl|\dxl|left|right|center|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)(\/|$)/.test(
        u,
      ),
  },
  { name: "Border", test: (u) => /^(border|divide|outline)/.test(u) },
  { name: "Radius", test: (u) => u.startsWith("rounded") },
  { name: "Shadow", test: (u) => /^(shadow|ring|inset-shadow)/.test(u) },
  { name: "Size", test: (u) => /^(h|min-h|max-h|w|min-w|max-w|size)-/.test(u) },
  { name: "Padding", test: (u) => /^p[xytrbles]?-/.test(u) },
  { name: "Gap", test: (u) => /^(gap|space)(-[xy])?-/.test(u) },
];

type State = { name: string; test: (variants: string) => boolean };

const states: State[] = [
  { name: "Focus", test: (v) => /focus/.test(v) },
  { name: "Hover", test: (v) => /hover/.test(v) },
  { name: "Disabled", test: (v) => /disabled/.test(v) },
  { name: "Invalid", test: (v) => /invalid/.test(v) },
  { name: "Icon", test: (v) => /svg/.test(v) },
];

// A class with a bracket value is coss's own detail. Own markup may not copy
// bracket values (ui-components.md), so the guide leaves them out.
function split(token: string): { variants: string; utility: string } | null {
  if (token.includes("[") || token.includes("(")) {
    return null;
  }
  const parts = token.split(":");
  const utility = parts.pop()!.replace(/^!/, "").replace(/^-/, "");
  return { variants: parts.join(":"), utility };
}

function classify(classes: string[]): Map<string, string[]> {
  const rows = new Map<string, Set<string>>();
  const add = (name: string, token: string) => {
    if (!rows.has(name)) {
      rows.set(name, new Set());
    }
    rows.get(name)!.add(token);
  };
  for (const token of classes) {
    const parsed = split(token);
    if (!parsed) {
      continue;
    }
    const state = parsed.variants
      ? states.find((s) => s.test(parsed.variants))
      : undefined;
    if (state) {
      add(state.name, token);
      continue;
    }
    if (parsed.variants && !/^(dark|sm|md|lg)$/.test(parsed.variants)) {
      continue;
    }
    const category = categories.find((c) => c.test(parsed.utility));
    if (category) {
      add(category.name, token);
    }
  }
  const order = [...categories, ...states].map((c) => c.name);
  return new Map(
    order
      .filter((name) => rows.has(name))
      .map((name) => [name, [...rows.get(name)!].toSorted()]),
  );
}

// The index after the bracket that closes the one at start. Brackets inside
// quoted strings do not count.
function close(source: string, start: number): number {
  const pairs: Record<string, string> = { "{": "}", "(": ")" };
  const want = pairs[source[start]!]!;
  let depth = 0;
  for (let index = start; index < source.length; index++) {
    const char = source[index]!;
    if (char === '"' || char === "'" || char === "`") {
      index = source.indexOf(char, index + 1);
      continue;
    }
    if (char === source[start]) {
      depth++;
    } else if (char === want && --depth === 0) {
      return index + 1;
    }
  }
  return source.length;
}

// The end of the JSX opening tag that starts at start: the first ">" outside
// strings and braces.
function tagEnd(source: string, start: number): number {
  for (let index = start; index < source.length; index++) {
    const char = source[index]!;
    if (char === '"' || char === "'") {
      index = source.indexOf(char, index + 1);
    } else if (char === "{") {
      index = close(source, index) - 1;
    } else if (char === ">") {
      return index + 1;
    }
  }
  return source.length;
}

// The bracket depth at each character. A string keeps the depth of its quote.
function depths(text: string): number[] {
  const result: number[] = [];
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === '"' || char === "'" || char === "`") {
      const stop = text.indexOf(char, index + 1);
      const end = stop < 0 ? text.length - 1 : stop;
      for (; index < end; index++) {
        result.push(depth);
      }
      result.push(depth);
    } else if ("({[".includes(char)) {
      result.push(depth);
      depth++;
    } else if (")}]".includes(char)) {
      depth--;
      result.push(depth);
    } else {
      result.push(depth);
    }
  }
  return result;
}

// The text with each string's content blanked, so that a search for names
// does not find words inside strings.
function blankStrings(text: string): string {
  return text.replace(/"[^"]*"/g, (m) => `"${" ".repeat(m.length - 2)}"`);
}

function atDepth(text: string, pattern: RegExp, depth: number) {
  const levels = depths(text);
  return [...text.matchAll(pattern)].filter((m) => levels[m.index] === depth);
}

// The expression that starts at index: a string, the content of a {...}
// value, or the text up to the next comma or closing bracket at its depth.
function expressionAt(text: string, index: number): string {
  const start = text.slice(index).search(/\S/) + index;
  if (text[start] === '"') {
    return text.slice(start, text.indexOf('"', start + 1) + 1);
  }
  if (text[start] === "{") {
    return text.slice(start + 1, close(text, start) - 1);
  }
  const levels = depths(text);
  let end = start;
  while (
    end < text.length &&
    !(levels[end] === levels[start] && /[,;]/.test(text[end]!)) &&
    !(levels[end]! < levels[start]!)
  ) {
    end++;
  }
  return text.slice(start, end);
}

// The classes that an expression passes: its strings, the direct arguments
// of cn(), and the value of a local const that it names. A nested call, such
// as buttonVariants({ variant: "outline" }), passes option names, not classes.
function expressionClasses(
  expression: string,
  consts: Map<string, string>,
  seen = new Set<string>(),
): string[] {
  const text = expression.trim();
  const levels = depths(text);
  const classes: string[] = [];
  // A cn() call anywhere at this depth passes classes, also inside a
  // condition such as `open && cn("...")`.
  for (const m of blankStrings(text).matchAll(/\bcn\(/g)) {
    if (levels[m.index] === 0) {
      const end = close(text, m.index + 2);
      classes.push(
        ...expressionClasses(text.slice(m.index + 3, end - 1), consts, seen),
      );
    }
  }
  // A string compared with === or !== is a value, not a class.
  for (const m of text.matchAll(/"([^"]*)"/g)) {
    const before = text.slice(0, m.index).trimEnd();
    const after = text.slice(m.index + m[0].length).trimStart();
    const compared = /[!=]==?$/.test(before) || /^[!=]==?/.test(after);
    if (levels[m.index] === 0 && !compared) {
      classes.push(...m[1]!.split(/\s+/));
    }
  }
  for (const m of blankStrings(text).matchAll(/\b[A-Za-z_]\w*\b(?!\s*[(:])/g)) {
    const value = consts.get(m[0]);
    if (levels[m.index] === 0 && value !== undefined && !seen.has(m[0])) {
      seen.add(m[0]);
      classes.push(...expressionClasses(value, consts, seen));
    }
  }
  return classes;
}

function localConsts(source: string): Map<string, string> {
  const consts = new Map<string, string>();
  for (const m of source.matchAll(/\bconst (\w+)\s*=\s*/g)) {
    consts.set(m[1]!, expressionAt(source, m.index + m[0].length));
  }
  return consts;
}

type Slot = { name: string; classes: string[] };

// Each coss part sets "data-slot" next to its default classes. A cva call
// lists the classes of each variant and size under the variant's key.
function slots(source: string): Slot[] {
  const result: Slot[] = [];
  for (const call of source.matchAll(/const (\w+) = cva\(([\s\S]*?)\n\);/g)) {
    const [, name, body] = call;
    const base = body!.match(/"([^"]*)"/);
    if (base) {
      result.push({ name: name!, classes: base[1]!.split(/\s+/) });
    }
    const variants = body!.slice(body!.indexOf("variants: {"));
    let group = "";
    let key = "";
    for (const line of variants.split("\n").slice(1)) {
      const opens = line.match(/^\s*(\w+): \{$/);
      if (opens) {
        group = opens[1]!;
        continue;
      }
      const entry = line.match(/^\s*"?([\w-]+)"?:\s*(?:"(.*)",?)?$/);
      const value = entry ? entry[2] : line.match(/^\s*"(.*)",?$/)?.[1];
      if (entry) {
        key = entry[1]!;
      }
      if (group && key && value !== undefined) {
        result.push({
          name: `${name} ${group}=${key}`,
          classes: value.split(/\s+/),
        });
      }
    }
  }
  // An element is a JSX opening tag or a props object. Its classes belong to
  // its own data-slot. An element without a data-slot is left out.
  const elements: string[] = [];
  for (const m of source.matchAll(/<[A-Za-z][\w.]*/g)) {
    elements.push(source.slice(m.index, tagEnd(source, m.index)));
  }
  for (const m of source.matchAll(/"data-slot":/g)) {
    let depth = 0;
    let open = m.index;
    for (; open > 0; open--) {
      if (source[open] === "}") {
        depth++;
      } else if (source[open] === "{" && depth-- === 0) {
        break;
      }
    }
    elements.push(source.slice(open, close(source, open)));
  }
  const consts = localConsts(source);
  const bySlot = new Map<string, Set<string>>();
  for (const element of elements) {
    // A tag's own attributes are at depth 0, an object's own keys at depth 1.
    // Deeper text, such as JSX in a render prop, is another element.
    const own = element.startsWith("<") ? 0 : 1;
    const slot = atDepth(element, /"?data-slot"?\s*[=:]\s*"([\w-]+)"/g, own)[0];
    const classes = atDepth(element, /\bclassName\s*[=:]/g, own).flatMap((m) =>
      expressionClasses(expressionAt(element, m.index + m[0].length), consts),
    );
    if (!slot || !classes.length) {
      continue;
    }
    if (!bySlot.has(slot[1]!)) {
      bySlot.set(slot[1]!, new Set());
    }
    for (const token of classes) {
      bySlot.get(slot[1]!)!.add(token);
    }
  }
  for (const [name, classes] of bySlot) {
    result.push({ name, classes: [...classes] });
  }
  return result;
}

function tokens(css: string, selector: string): Map<string, string> {
  const block = css.match(
    new RegExp(`\\n\\s*${selector} \\{([\\s\\S]*?)\\n\\s*\\}`),
  );
  const map = new Map<string, string>();
  for (const [, name, value] of block?.[1]!.matchAll(
    /--([\w-]+):\s*([^;]+);/g,
  ) ?? []) {
    map.set(name!, value!.trim());
  }
  return map;
}

export async function render(root: string): Promise<string> {
  const directory = path.join(root, "client/src/features/core/ui");
  const css = await readFile(path.join(directory, "coss.css"), "utf8");
  const light = tokens(css, ":root");
  const dark = tokens(css, "\\.dark");
  const files = (
    await readdir(path.join(directory, "coss"), { recursive: true })
  )
    .filter((name) => name.endsWith(".tsx"))
    .toSorted();

  const lines = [
    "# UI style guide",
    "",
    "<!-- Generated by `pnpm run ui:style-guide` from coss.css and the coss parts. Do not edit. -->",
    "",
    "This guide lists the tokens and Tailwind classes that the stock coss parts",
    "use. Read it before you write markup that coss does not supply. Use the",
    "same token and class for the same role, and invent no color, size, radius,",
    "shadow, or spacing. Classes with bracket values are left out, because own",
    "markup does not use them. `ui-components.md` has the rules.",
    "",
    "An inline waveform in a control row must not be taller than the controls of the row. `Waveform` and `LiveWaveform` are `h-8` by default. Do not give them a larger height in a row, because the row then grows when recording starts.",
    "",
    "## Color tokens",
    "",
    "Use the Tailwind class of the role, such as `bg-card` or",
    "`text-muted-foreground`, never the raw value.",
    "",
    "| Token | Light | Dark |",
    "| --- | --- | --- |",
  ];
  for (const [name, value] of light) {
    lines.push(
      `| \`--${name}\` | \`${value}\` | \`${dark.get(name) ?? value}\` |`,
    );
  }

  const scale = new Map<string, Map<string, number>>();
  const parts: string[] = [];
  for (const file of files) {
    const source = await readFile(path.join(directory, "coss", file), "utf8");
    const found = slots(source);
    if (!found.length) {
      continue;
    }
    parts.push("", `### ${file.replace(/\.tsx$/, "")}`, "");
    for (const slot of found) {
      const rows = classify(slot.classes);
      if (!rows.size) {
        continue;
      }
      const cells = [...rows]
        .map(
          ([name, list]) => `${name}: ${list.map((c) => `\`${c}\``).join(" ")}`,
        )
        .join("<br>");
      parts.push(`- **${slot.name}**<br>${cells}`);
      for (const [name, list] of rows) {
        if (!scale.has(name)) {
          scale.set(name, new Map());
        }
        for (const token of list) {
          const counts = scale.get(name)!;
          counts.set(token, (counts.get(token) ?? 0) + 1);
        }
      }
    }
  }

  lines.push(
    "",
    "## Scale",
    "",
    "Each value that the coss parts use, with the number of parts that use it.",
    "Pick a value from this list.",
    "",
  );
  for (const name of ["Text", "Radius", "Shadow", "Size", "Padding", "Gap"]) {
    const counts = scale.get(name);
    if (!counts) {
      continue;
    }
    const list = [...counts]
      .filter(([token]) => !token.includes(":"))
      // A fixed locale: the order must not depend on the computer.
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"))
      .map(([token, count]) => `\`${token}\` ${count}`)
      .join(", ");
    lines.push(`- **${name}:** ${list}`);
  }

  lines.push(
    "",
    "## Parts",
    "",
    "The classes of each coss part and slot, by role. A slot is the",
    "`data-slot` value of the element.",
    ...parts,
    "",
  );
  return lines.join("\n");
}

export async function writeStyleGuide(root: string): Promise<void> {
  await writeFile(path.join(root, styleGuidePath), await render(root));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: { root: { type: "string" }, check: { type: "boolean" } },
  });
  const root = path.resolve(
    values.root ?? fileURLToPath(new URL("..", import.meta.url)),
  );
  const target = path.join(root, styleGuidePath);
  const text = await render(root);
  if (values.check) {
    const current = await readFile(target, "utf8").catch(() => "");
    if (current !== text) {
      const version = readVersionFile({ root });
      const templateOwned =
        version &&
        !isProjectPath({ ownPaths: version.ownPaths, file: styleGuidePath });
      console.error(
        `${styleGuidePath} does not match the coss parts. Run pnpm run ui:style-guide.${templateOwned ? ` The template owns this file. If the project selects other coss parts than the template, a person first runs pnpm run template:sync own ${styleGuidePath} "<reason>".` : ""}`,
      );
      process.exit(1);
    }
    console.log("The UI style guide matches the coss parts.");
  } else {
    await writeFile(target, text);
    console.log(`Wrote ${styleGuidePath}.`);
  }
}
