import { expect } from 'e2e'
import { test } from '../../../extension/fixtures.ts'

test('a PDF opened through the extension viewer link shows in the Memex reader', async ({
    browser,
    screen,
    extension,
    signedInExtension,
}) => {
    expect(signedInExtension.id).toBeTruthy()
    // A stable arXiv PDF; options.html#viewer is where the extension sends PDFs.
    const pdfUrl = 'https://arxiv.org/pdf/1706.03762'
    await extension.openPage(browser, `options.html#viewer?url=${pdfUrl}`)
    await browser.waitForURL(
        new RegExp(`^${extension.namespace.serverOrigin}/read/`),
    )
    // The paper's own title, from the PDF.
    await expect(
        screen.getByText('Attention Is All You Need').first(),
    ).toBeVisible({ timeout: 30_000 })
})
