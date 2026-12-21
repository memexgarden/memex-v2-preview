export function sourceFiles(
  output: string,
  prefix = "src/features/core/ui/",
): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  let current: { name: string; count: number; lines: string[] } | undefined;
  const finish = () => {
    if (!current) {
      return;
    }
    if (current.lines.length !== current.count) {
      throw new Error(`Incomplete CLI source for ${current.name}.`);
    }
    result.set(current.name, Buffer.from(current.lines.join("\n")));
  };
  for (const line of output.split(/\r?\n/)) {
    const header = line.match(/^├ (src\/\S+) \([^)]+\) (\d+) lines$/);
    if (header) {
      finish();
      const name = header[1]!;
      if (!name.startsWith(prefix) || name.includes("..") || result.has(name)) {
        throw new Error(`Unexpected CLI source: ${name}`);
      }
      current = { name, count: Number(header[2]), lines: [] };
    } else if (current && line.startsWith("│ │ ")) {
      current.lines.push(line.slice(4));
    }
  }
  finish();
  if (!result.size) {
    throw new Error("The CLI returned no source files.");
  }
  return result;
}
