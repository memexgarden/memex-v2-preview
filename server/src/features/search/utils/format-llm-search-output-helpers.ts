export function appendYamlBlock(
  lines: string[],
  indent: number,
  key: string,
  value: string,
): void {
  lines.push(`${"  ".repeat(indent)}${key}: |`);
  for (const line of value.split("\n")) {
    lines.push(`${"  ".repeat(indent + 1)}${line}`);
  }
}
