/**
 * Return true if `char` is ASCII whitespace or a nonbreaking space (U+00A0).
 */
function isSpace(char: string) {
  switch (char) {
    case " ":
    case "\f":
    case "\n":
    case "\r":
    case "\t":
    case "\v":
    case "\u00a0": // nbsp
      return true;
    default:
      return false;
  }
}

export const isNotSpace = (char: string) => !isSpace(char);

/**
 * Return a string with spaces stripped.
 *
 * This function optimizes for performance of stripping the main space chars
 * that PDF.js generates over handling all kinds of whitespace that could
 * occur in a string.
 */
export function stripSpaces(str: string) {
  let stripped = "";
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (isSpace(char)) {
      continue;
    }
    stripped += char;
  }
  return stripped;
}
