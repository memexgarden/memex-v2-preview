import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Browser, test as webTest } from '@e2e-dev/web'
import type { Locator } from 'e2e'
import {
    type Box,
    cropRegion,
    measure,
    type Measurement,
    writeScaledCrop,
} from './evidence-image.ts'

/**
 * UI review evidence from the scenarios themselves: a scenario marks a state
 * worth reviewing with `await evidence.capture('<state>', locator?)`, and a
 * run with `E2E_EVIDENCE=<dir>` saves a screenshot of it in each theme, with
 * one manifest line per picture. Without `E2E_EVIDENCE` it does nothing.
 *
 * - `E2E_EVIDENCE`: output folder, outside Git (absolute, or relative to
 *   the repository; inside the repository it must be git-ignored, such as
 *   `.cache/ui-evidence/...`). Never a baseline: nothing compares against it.
 * - `E2E_EVIDENCE_THEMES`: `light,dark` by default. The run starts in the
 *   first; each capture switches through all and back.
 * - `E2E_EVIDENCE_WIDTH`: the viewport width of the whole run (`390`,
 *   `1280`, ...), set before the scenario's first page: 1280 x 720 on a
 *   desktop, 390 x 844 on a phone width. A state is reached at that width by
 *   the flow itself; `pnpm run ui:evidence` runs each width.
 * - `E2E_EVIDENCE_REF`: what the manifest records as the source, default
 *   the checkout's commit (`-dirty` with uncommitted changes).
 *
 * Pictures are small on purpose, to save the tokens of the agents that read
 * them: a capture with a locator keeps only that element (plus a margin), at
 * 0.75 CSS pixels per image pixel (540p of a 720p window). Pass `scale: 1`
 * only when the change needs it: lines of 1-2 px (borders, outlines, focus
 * rings, dividers), close colours, or small text that is the subject. Never
 * below 0.75: text blurs and thin lines vanish. The manifest holds the
 * numbers to measure (DOM boxes, spacing, borders, colours), so the picture
 * is only for the look.
 *
 * The 390 px run is a narrow desktop browser: the web engine emulates no
 * touch, so a touch-only state needs other evidence.
 */
export interface Evidence {
    /** True when this run saves evidence. */
    readonly enabled: boolean
    /**
     * Saves the current screen as `state`, in each configured theme. With a
     * locator it first waits for that control to be visible and records its
     * box in the manifest. A no-op without `E2E_EVIDENCE`.
     */
    capture(
        state: string,
        target?: Locator,
        options?: CaptureOptions,
    ): Promise<void>
}

export interface CaptureOptions {
    /** CSS pixels per image pixel: 0.75 (default) or 1 for thin lines, close colours and small text. */
    scale?: 0.75 | 1
    /** The whole viewport instead of the target, for a state about page layout. */
    layout?: boolean
    /** More elements to measure in the manifest, by name. */
    measure?: Record<string, Locator>
}

/** One line of `manifest.jsonl`. */
export interface EvidenceRecord {
    /** Scenario file, relative to testing/e2e. */
    scenario: string
    /** The runner's result folder of the test, unique per test title. */
    test: string
    state: string
    theme: string
    width: number
    height: number
    ref: string
    /** PNG path, relative to the evidence folder. */
    file: string
    /** False when the app did not switch to the theme (a fixed preference). */
    themeApplied: boolean
    target: Box | null
    /** Image pixels per CSS pixel of the written picture, measured from it. */
    scale: number
    /** The part of the viewport in the picture, in CSS pixels. */
    crop: Box
    image: { width: number; height: number }
    /** `target` and each `measure` element, in this theme. */
    measurements: Record<string, Measurement>
    capturedAt: string
}

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]
const STATE_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const SCALES = [0.75, 1]
const e2eRoot = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(e2eRoot, '../..')

interface EvidenceConfig {
    dir: string
    themes: Theme[]
    width: number | null
    ref: string
}

let cachedConfig: EvidenceConfig | null | undefined

function evidenceConfig(): EvidenceConfig | null {
    if (cachedConfig !== undefined) return cachedConfig
    const dirText = process.env.E2E_EVIDENCE?.trim()
    if (!dirText) return (cachedConfig = null)
    const dir = isAbsolute(dirText) ? dirText : resolve(repoRoot, dirText)
    mkdirSync(dir, { recursive: true })
    if (isInside(repoRoot, dir) && !gitIgnored(dir)) {
        throw new Error(
            `E2E_EVIDENCE=${dirText} is inside the repository and not git-ignored. Use a folder under .cache/ or outside the repository.`,
        )
    }
    const themes = (process.env.E2E_EVIDENCE_THEMES?.trim() || 'light,dark')
        .split(',')
        .map((theme) => theme.trim())
    for (const theme of themes) {
        if (!(THEMES as readonly string[]).includes(theme)) {
            throw new Error(
                `E2E_EVIDENCE_THEMES takes light and dark, got "${theme}"`,
            )
        }
    }
    const widthText = process.env.E2E_EVIDENCE_WIDTH?.trim()
    const width = widthText ? Number(widthText) : null
    if (width !== null && (!Number.isInteger(width) || width < 200)) {
        throw new Error(
            `E2E_EVIDENCE_WIDTH must be a whole number of pixels, got "${widthText}"`,
        )
    }
    return (cachedConfig = {
        dir,
        themes: themes as Theme[],
        width,
        ref: process.env.E2E_EVIDENCE_REF?.trim() || checkoutRef(),
    })
}

function isInside(parent: string, child: string): boolean {
    const path = relative(parent, child)
    return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

function gitIgnored(path: string): boolean {
    try {
        execFileSync('git', ['check-ignore', '-q', path], { cwd: repoRoot })
        return true
    } catch {
        return false
    }
}

function checkoutRef(): string {
    const git = (args: string[]) =>
        execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
    const dirty = git(['status', '--porcelain', '--', 'client', 'common'])
    return `${git(['rev-parse', '--short', 'HEAD'])}${dirty ? '-dirty' : ''}`
}

/** Heights of the review widths (ui-patterns.md "Before handoff"). */
function viewportHeight(width: number): number {
    return width < 600 ? 844 : 720
}

/** The scenario file that called `capture`, from the call stack. */
function callingScenario(): string {
    const stack = new Error().stack ?? ''
    for (const line of stack.split('\n')) {
        const match = /(?:file:\/\/)?(\/[^\s():]+\.e2e\.ts)/.exec(line)
        if (match?.[1]) return relative(e2eRoot, match[1]).split(sep).join('/')
    }
    return 'unknown-scenario'
}

/** The test's result folder, from the path of an attempt screenshot. */
function testFolder(screenshotPath: string): string {
    const parts = screenshotPath.split(sep)
    const index = parts.lastIndexOf('results')
    return index >= 0 && parts[index + 1] ? parts[index + 1]! : 'unknown-test'
}

/**
 * Waits until every element carrying the app's theme (`data-memex-theme`:
 * the web app's root, the extension's in-page host) shows `theme`, then for
 * finite animations to end, then for two frames. Returns whether the theme
 * showed; a page without Memex UI has nothing to wait for.
 */
async function settle(browser: Browser, theme: Theme): Promise<boolean> {
    // No named helpers inside: the function is sent to the page as source.
    return browser.evaluate(async (wanted: string) => {
        const deadline = Date.now() + 5_000
        let applied = false
        while (!applied) {
            applied = [
                ...document.querySelectorAll<HTMLElement>('[data-memex-theme]'),
            ].every((element) => element.dataset.memexTheme === wanted)
            if (applied || Date.now() > deadline) break
            await new Promise((done) => requestAnimationFrame(done))
        }
        const finite = document
            .getAnimations()
            .filter(
                (animation) =>
                    animation.playState === 'running' &&
                    animation.effect?.getComputedTiming().endTime !== Infinity,
            )
        await Promise.race([
            Promise.allSettled(finite.map((animation) => animation.finished)),
            new Promise((done) => setTimeout(done, 2_000)),
        ])
        await new Promise((done) => requestAnimationFrame(done))
        await new Promise((done) => requestAnimationFrame(done))
        return applied
    }, theme)
}

const disabled: Evidence = {
    enabled: false,
    async capture() {},
}

/**
 * The `evidence` fixture of the web and extension `test`s. `app.screenshot`
 * takes each picture (secure fields masked); its crop is written to
 * `<E2E_EVIDENCE>/<scenario>/<state>.<width>.<theme>.png`.
 */
export async function evidenceFixture(
    {
        app,
        browser,
    }: {
        app: { screenshot(label?: string): Promise<string> }
        browser: Browser
    },
    use: (evidence: Evidence) => Promise<void>,
): Promise<void> {
    const config = evidenceConfig()
    if (!config) {
        await use(disabled)
        return
    }
    const [firstTheme] = config.themes
    if (config.width !== null) {
        await browser.setViewport({
            width: config.width,
            height: viewportHeight(config.width),
        })
    }
    await browser.emulateMedia({ colorScheme: firstTheme })
    await use({
        enabled: true,
        async capture(state, target, options = {}) {
            if (!STATE_PATTERN.test(state)) {
                throw new Error(
                    `An evidence state is lowercase letters, digits and dashes, got "${state}"`,
                )
            }
            const scale = options.scale ?? 0.75
            if (!SCALES.includes(scale)) {
                throw new Error(
                    `An evidence scale is 0.75 or 1, got ${scale}: never below 0.75`,
                )
            }
            const scenario = callingScenario()
            const folder = scenario
                .replace(/\.e2e\.ts$/, '')
                .replaceAll('/', '--')
            if (target) await target.waitFor()
            const size = await browser.evaluate(() => [
                window.innerWidth,
                window.innerHeight,
            ])
            const [innerWidth = 0, innerHeight = 0] = size as number[]
            const viewport = {
                x: 0,
                y: 0,
                width: innerWidth,
                height: innerHeight,
            }
            // The run's width names the picture, so it pairs with the other
            // side of a comparison whatever a scrollbar takes.
            const width = config.width ?? innerWidth
            for (const theme of config.themes) {
                await browser.emulateMedia({ colorScheme: theme })
                const themeApplied = await settle(browser, theme)
                const box = target ? await target.boundingBox() : null
                const boxes: Record<string, Box> = {}
                if (box) boxes.target = box
                for (const [name, locator] of Object.entries(
                    options.measure ?? {},
                )) {
                    const measured = await locator.boundingBox()
                    if (measured) boxes[name] = measured
                }
                const measurements = await measure(browser, boxes)
                const shot = await app.screenshot(`evidence-${state}-${theme}`)
                const file = `${folder}/${state}.${width}.${theme}.png`
                mkdirSync(resolve(config.dir, folder), { recursive: true })
                const crop = cropRegion(options.layout ? null : box, viewport)
                const image = await writeScaledCrop({
                    screenshot: shot,
                    out: resolve(config.dir, file),
                    region: crop,
                    viewport,
                    scale,
                })
                // The scale the picture has, which a reviewer can trust.
                const written =
                    Math.round((image.width / crop.width) * 100) / 100
                const record: EvidenceRecord = {
                    scenario,
                    test: testFolder(shot),
                    state,
                    theme,
                    width,
                    height: innerHeight,
                    ref: config.ref,
                    file,
                    themeApplied,
                    target: box,
                    scale: written,
                    crop,
                    image,
                    measurements,
                    capturedAt: new Date().toISOString(),
                }
                appendFileSync(
                    resolve(config.dir, 'manifest.jsonl'),
                    `${JSON.stringify(record)}\n`,
                )
            }
            if (config.themes.length > 1) {
                await browser.emulateMedia({ colorScheme: firstTheme })
                await settle(browser, firstTheme!)
            }
        },
    })
}

/**
 * The base of the web `test`: fixtures.ts extends it with the account
 * fixtures, so every web scenario gets `evidence`.
 */
export const base = webTest.extend<{ evidence: Evidence }>({
    evidence: evidenceFixture,
})
