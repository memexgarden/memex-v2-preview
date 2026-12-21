import type { BrowserFileServiceInterface } from '../../../services/browser-file'

/**
 * Reads and tries to JSON-parse a file
 * @return - Promise that resolves to parsed content or rejects with any error
 *           that occurred during parsing
 */
export async function readJSONFile(
    file: File,
    browserFileService: Pick<BrowserFileServiceInterface, 'readBlobAsText'>,
): Promise<unknown> {
    const content = await browserFileService.readBlobAsText(file)
    return JSON.parse(content)
}
