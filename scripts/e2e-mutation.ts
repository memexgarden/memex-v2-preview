export function mutateAssertion(
  source: string,
  expected: string,
  replacement: string,
) {
  const matcher =
    /^\.(toHaveText|toContainText|toHaveValue|toHaveCount|toHaveURL|toHaveTitle|toBe|toEqual|toStrictEqual|toContain|toMatch)\([\s\S]+\)$/.exec(
      expected,
    );
  const prefix = `.${matcher?.[1]}(`;
  if (
    !matcher ||
    !replacement.startsWith(prefix) ||
    !replacement.endsWith(")")
  ) {
    throw new Error("Change one valued assertion, keeping its matcher.");
  }
  try {
    JSON.parse(replacement.slice(prefix.length, -1));
  } catch {
    throw new Error(
      "The wrong expectation must be a JSON literal, not executable setup or actions.",
    );
  }
  if (expected === replacement || source.split(expected).length !== 2) {
    throw new Error(
      "Select exactly one assertion and a different expectation.",
    );
  }
  return {
    source: source.replace(expected, replacement),
    line: source.slice(0, source.indexOf(expected)).split("\n").length,
  };
}
