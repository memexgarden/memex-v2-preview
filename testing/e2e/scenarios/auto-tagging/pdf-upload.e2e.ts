import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    createKeywordRule,
    realFile,
    signIn,
    tagContent,
    test,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'

// Real file with provenance in .cache/e2e-round/files/README.md (arXiv
// 1706.03762v7). Its extracted text contains the whole word "transformer"
// 28 times, 3 of them on the first page (checked with pypdf on 2026-12-15).
const PAPER = 'attention-is-all-you-need-1706.03762v7.pdf'
// The title printed on the paper's first page.
const PAPER_TITLE = 'Attention Is All You Need'
const KEYWORD = 'transformer'

describe('auto-tag an uploaded PDF', () => {
    test(
        'tags a PDF that contains the keyword once it is processed',
        { timeout: 420_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Machine learning', [])
            await createKeywordRule(account, tag.id, KEYWORD)
            await signIn(app, browser, account)
            const addContent = new AddContentPageObject(app, screen)
            await addContent.goto()
            await expect(addContent.emptyLibraryMessage).toBeVisible()

            await addContent.uploadFiles([realFile(PAPER)])

            await expect(addContent.cardTitles(PAPER_TITLE)).toHaveCount(1, {
                timeout: 240_000,
            })
            await expect(addContent.cardTag(PAPER_TITLE, tag.name)).toBeVisible(
                { timeout: 120_000 },
            )
            const entries = await backend.rows<{ content_id: string }>(
                account,
                'user_content_entities',
                { select: 'content_id' },
            )
            expect(entries).toHaveLength(1)
            const tags = await backend.rows<{ tag_id: string }>(
                account,
                'user_content_entity_tags',
                {
                    select: 'tag_id',
                    content_entity_id: `eq.${entries[0]!.content_id}`,
                },
            )
            expect(tags.map((row) => row.tag_id)).toEqual([tag.id])
            await browser.reload()
            await expect(
                addContent.cardTag(PAPER_TITLE, tag.name),
            ).toBeVisible()
        },
    )
})
