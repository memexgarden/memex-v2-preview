/**
 * A search chunk row stores its text in one of two forms (full text, or only
 * its context with the passage on the anchor selector). Readers never read the
 * `text` column: they select the computed field that returns the whole text,
 * aliased back to `text`, and pass each row through `requireSearchChunkText`.
 *
 * ```ts
 * db.from('content_search_chunks').select('id, text:chunk_text')
 * ```
 */
export function requireSearchChunkText(row: {
    id?: string
    text: string | null
}): string {
    if (row.text == null) {
        throw new Error(
            `Search chunk ${row.id ?? '(unknown)'} returned no text from chunk_text`,
        )
    }
    return row.text
}
