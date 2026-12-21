function trimLeadingAndTrailingEmptyLines(str: string): string {
    return str.replace(/^\s*\n|\n\s*$/g, '')
}

/**
 * Remove specified indentation from each line of a string.
 */
function dedentStr(str: string, indent: number) {
    const indentRegexp = new RegExp(`^ {${indent}}`, 'gm')
    return str.replace(indentRegexp, '')
}

/**
 * Remove leading spaces from the template strings and insert the parameters
 * verbatim.
 */
function dedent(strings: string[], ...params: unknown[]) {
    // Count spaces and tabs before the first non-whitespace character of each
    // nonblank line in the joined strings. Use the smallest count. The removal
    // step matches only spaces.
    const match = strings.join('').match(/^[ \t]*(?=\S)/gm)
    const smallestIndent = match ? Math.min(...match.map((el) => el.length)) : 0

    // Dedent every individual string while interpolating params
    // Those strings which are not the beginning of a line will have zero-indent
    // and dedenting will have no effect
    let result = ''
    for (const [i, param] of params.entries()) {
        result += dedentStr(strings[i], smallestIndent)
        result += param
    }

    return result + dedentStr(strings[strings.length - 1], smallestIndent)
}

/**
 * Dedent the template and insert its parameters, then remove leading and
 * trailing empty lines.
 *
 * This is useful to improve readability for multi-line template literals,
 * where you don't want to
 *  1) start the first line right after the first backtick.
 *  2) indent the string inconsistently with the rest of the code.
 *
 * This function allows to move from this:
 *   function foo(arg) {
 *     if (arg === 3) {
 *       console.log(`First line
 *   Second line
 *   ${var}
 *   Fourth line`);
 *     }
 *   }
 *
 * to this:
 *   function foo(arg) {
 *     if (arg === 3) {
 *       console.log(trimAndDedent`
 *         First line
 *         Second line
 *         ${var}
 *         Fourth line
 *       `);
 *     }
 *   }
 */
export function trimAndDedent(
    strings: TemplateStringsArray,
    ...params: unknown[]
): string {
    return trimLeadingAndTrailingEmptyLines(dedent([...strings], ...params))
}
