// The dashboard rendering benchmark on the template runner in
// testing/performance/. docs/agents/ci.md describes the fields.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

const rows = '[data-grid-pagination-item="result"]'
const frame = '[role="article"]'
// The files that build the demo library: preview-pages.ts and the files it
// loads data from. A change to one is a new dataset. Rendering files, such as
// card-preview.ts, stay out, so their changes are compared with the baseline.
const demo = 'client/touchpoints/web/website/features/landing-page'
const demoData = [
    'demo-content.ts',
    'preview-assets.ts',
    'preview-pages-opening.ts',
    'preview-pages-research.ts',
    'preview-pages-social.ts',
    'preview-pages.ts',
    'tiktok-transcript.json',
]

function demoHash() {
    const hash = createHash('sha256')
    for (const file of demoData) {
        hash.update(file).update(readFileSync(join(demo, file)))
    }
    return hash.digest('hex')
}

// Playwright serializes this function without module scope.
function installDashboardLayout(row) {
    const all = () => [...globalThis.document.querySelectorAll(row)]
    globalThis.dashboardLayout = {
        scroller() {
            let parent = all()[0]?.parentElement
            while (
                parent &&
                !(
                    parent.scrollHeight > parent.clientHeight &&
                    ['auto', 'scroll'].includes(
                        globalThis.getComputedStyle(parent).overflowY,
                    )
                )
            ) {
                parent = parent.parentElement
            }
            if (!parent) throw new Error('missing-scroll-container')
            return parent
        },
        layout(index) {
            const ends = new Map()
            const boxes = all().map((element) => {
                const box = element.getBoundingClientRect()
                const lane = element.dataset.columnIndex
                const last = ends.get(lane)
                if (last != null && box.top < last - 1)
                    throw new Error('overlapping-results')
                ends.set(lane, box.bottom)
                return {
                    index: Number(element.dataset.index),
                    lane,
                    top: box.top,
                    height: box.height,
                }
            })
            const card = boxes.find((box) => box.index === index)
            if (!card || card.height <= 0)
                throw new Error('missing-target-card')
            const following = boxes.filter(
                (box) => box.lane === card.lane && box.index > index,
            )
            if (!following.length) throw new Error('missing-following-results')
            return {
                height: card.height,
                offsets: Object.fromEntries(
                    following.map((box) => [
                        box.index,
                        box.top - card.top - card.height,
                    ]),
                ),
            }
        },
    }
}

function checkColumn(before, after, expanded) {
    if (
        expanded
            ? after.height <= before.height
            : Math.abs(after.height - before.height) > 1
    )
        throw new Error('incorrect-card-height')
    let compared = 0
    for (const [index, offset] of Object.entries(before.offsets)) {
        const current = after.offsets[index]
        if (current == null) continue
        if (Math.abs(current - offset) > 2)
            throw new Error('stale-column-spacing')
        compared++
    }
    if (!compared) throw new Error('no-comparable-following-results')
}

// The offline web bundle with the captured demo library. No account,
// backend or external API takes part.
async function start() {
    const cache = resolve('.cache/render-benchmark')
    mkdirSync(cache, { recursive: true })
    const dir = mkdtempSync(join(cache, 'site-'))
    const site = join(dir, 'site')
    try {
        execFileSync(
            process.execPath,
            ['testing/search-evals/speed/dashboard-render/bundle.mjs'],
            {
                stdio: 'inherit',
                env: { ...process.env, MEMEX_WEB_OUT_DIR: site },
            },
        )
        const { preview } = await import('vite')
        const server = await preview({
            configFile: false,
            root: dirname(site),
            publicDir: false,
            build: { outDir: site },
            preview: { host: '127.0.0.1', port: 4173, strictPort: false },
        })
        return {
            origin: server.resolvedUrls.local[0].replace(/\/$/, ''),
            async stop() {
                try {
                    await server.close()
                } finally {
                    rmSync(dir, { recursive: true, force: true })
                }
            },
        }
    } catch (error) {
        rmSync(dir, { recursive: true, force: true })
        throw error
    }
}

async function journey({ page, origin, phase, afterPaint }) {
    await page.addInitScript(installDashboardLayout, rows)
    await phase('open', async () => {
        await page.goto(origin + '/dashboard?demo=hero-preview', {
            waitUntil: 'domcontentloaded',
        })
        await page
            .locator(rows + ' ' + frame)
            .first()
            .waitFor()
        await afterPaint()
        await page.evaluate(() =>
            globalThis.document.fonts.ready.then(() => undefined),
        )
    })
    const target = page
        .locator(rows + ':not([data-measure-result-height])')
        .filter({
            has: page.getByLabel('Expand result card', { exact: true }),
        })
        .first()
    await target.waitFor()
    const index = Number(await target.getAttribute('data-index'))
    const card = page.locator(rows + '[data-index="' + index + '"]')
    const layout = () =>
        page.evaluate((i) => globalThis.dashboardLayout.layout(i), index)
    const toggle = async (expand) => {
        const control = card
            .getByLabel(
                expand ? 'Expand result card' : 'Collapse result card',
                {
                    exact: true,
                },
            )
            .first()
        await control.scrollIntoViewIfNeeded()
        await afterPaint()
        await phase(expand ? 'expand' : 'collapse', () =>
            control.evaluate(async (button, open) => {
                const article = button.closest('[role="article"]')
                button.click()
                for (let i = 0; i < 120; i++) {
                    await new Promise((resolve) =>
                        globalThis.requestAnimationFrame(resolve),
                    )
                    if (
                        (article.dataset.resultCardExpanded === 'true') ===
                        open
                    ) {
                        return globalThis.performanceProbe.afterPaint()
                    }
                }
                throw new Error('card-toggle-timeout')
            }, expand),
        )
        return layout()
    }
    const before = await layout()
    checkColumn(before, await toggle(true), true)
    checkColumn(before, await toggle(false), false)
    // Leave the card open as it scrolls out of the virtual list.
    await card
        .getByLabel('Expand result card', { exact: true })
        .first()
        .evaluate((button) => button.click())
    await card.locator('[data-result-card-expanded="true"]').first().waitFor()
    await afterPaint()
    await phase('scroll', async () => {
        await page.evaluate(async () => {
            const list = globalThis.dashboardLayout.scroller()
            for (let step = 0; step < 30; step++) {
                list.scrollTop += list.clientHeight / 3
                await new Promise((resolve) =>
                    globalThis.requestAnimationFrame(resolve),
                )
            }
            return globalThis.performanceProbe.afterPaint()
        })
        await card.waitFor({ state: 'detached' })
    })
    await phase('return', async () => {
        await page.evaluate(() => {
            globalThis.dashboardLayout.scroller().scrollTop = 0
        })
        await card.waitFor()
    })
    checkColumn(before, await layout(), false)
    return { target: index }
}

export default {
    // The dataset follows the captured demo library. Change `journeyVersion`
    // when the journey changes. Either change needs `pnpm run benchmark:update`.
    dataset: 'hero-preview-' + demoHash(),
    journeyVersion: 'result-card-toggle-v1',
    // Hosted runs wait until Memex is open source.
    automatic: { local: true, hosted: false },
    threshold: 0.2,
    metrics: [
        'commits',
        'mounts',
        'updates',
        'unmounts',
        'rowMeasurements',
        'measuredRows',
        'rowRemounts',
        'layouts',
        'styleRecalculations',
    ],
    paths: {
        include: [
            'client/',
            'common/',
            'package.json',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'patches/',
            'testing/search-evals/speed/dashboard-render/bundle.mjs',
        ],
        exclude: [
            '*.md',
            '*.mdx',
            '*.test.ts',
            '*.test.tsx',
            '*.spec.ts',
            '*.spec.tsx',
            'client/touchpoints/mobile/',
        ],
    },
    probe: { rows, rowKey: 'data-index' },
    chromium: async () => (await import('playwright')).chromium,
    start,
    journey,
}
