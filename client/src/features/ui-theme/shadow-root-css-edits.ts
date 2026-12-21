/** A change the build made for shadow roots: the range in the changed CSS and the text it replaced. */
export type ShadowRootCssEdit = [start: number, end: number, original: string]

/**
 * Turns the shadow-root CSS that the build made
 * (`build-config/plugins/shadow-root-styles.ts`) back into the stock CSS for a
 * document. Each pass holds the edits of one build step, the last step first.
 */
export function undoShadowRootCssEdits(
    css: string,
    passes: ShadowRootCssEdit[][],
): string {
    let result = css
    for (const edits of passes) {
        const parts: string[] = []
        let cursor = 0
        for (const [start, end, original] of edits) {
            parts.push(result.slice(cursor, start), original)
            cursor = end
        }
        parts.push(result.slice(cursor))
        result = parts.join('')
    }
    return result
}
