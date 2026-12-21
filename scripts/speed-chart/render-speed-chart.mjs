// Renders a speed-improvement chart card (Memex dark theme) to PNG.
// Usage: node scripts/speed-chart/render-speed-chart.mjs <spec.json> [out.png]
// Spec: { title, subtitle, headline, start: { value, label }, end: { value, label }, seed?, output? }
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const specPath = process.argv[2]
if (!specPath) {
    console.error('Usage: render-speed-chart.mjs <spec.json> [out.png]')
    process.exit(1)
}
const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const output = resolve(process.argv[3] ?? spec.output ?? 'speed-chart.png')

const font = readFileSync(
    resolve(repoRoot, 'node_modules/cal-sans/fonts/calsans-var-full/CalSansVF.ttf'),
).toString('base64')
const logo = readFileSync(
    resolve(repoRoot, 'client/src/files/images/logo_text_light.webp'),
).toString('base64')

// Dark theme tokens from client/src/features/core/ui/coss.css
const theme = {
    background: '#161616',
    card: '#1b1b1b',
    foreground: '#f5f5f5',
    muted: '#818181',
    border: '#292929',
    line: '#00bc7d',
    accent: '#00d492',
}

// Layout in a 800x450 viewBox, rendered at 3x.
const W = 800
const H = 450
const cardInset = 24.5
const pad = 49.5
const left = cardInset + pad
const right = W - cardInset - pad
const top = cardInset + pad
const bottom = H - cardInset - pad
const chartTop = 260
const headlineSize = 132
const headlineWeight = 700 // heaviest weight Cal Sans has

function random(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

// Irregular downward trend between the two real measurements. Interior
// points are illustrative and stay strictly between start and end.
function trendPoints(start, end, seed) {
    const rand = random(seed)
    const count = 9 + Math.floor(rand() * 4)
    const xs = [0]
    for (let i = 1; i < count; i++) xs.push(i + (rand() - 0.5) * 0.8)
    xs.push(count)
    const span = start - end
    return xs.map((x, i) => {
        const t = x / count
        if (i === 0) return { t: 0, v: start }
        if (i === xs.length - 1) return { t: 1, v: end }
        const base = start - span * (0.55 * t + 0.45 * t * t * (3 - 2 * t))
        const amplitude = span * (0.02 + rand() * 0.1)
        const noise = (i % 2 ? 1 : -1) * (0.3 + rand() * 0.7) * amplitude
        const v = Math.min(start - span * 0.04, Math.max(end + span * 0.06, base + noise))
        return { t, v }
    })
}

function smoothPath(points) {
    let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
    for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[Math.max(0, i - 1)]
        const p1 = points[i]
        const p2 = points[i + 1]
        const p3 = points[Math.min(points.length - 1, i + 2)]
        const k = 1 / 6
        const c1 = { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k }
        const c2 = { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k }
        d += ` C${c1.x.toFixed(1)} ${c1.y.toFixed(1)} ${c2.x.toFixed(1)} ${c2.y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    }
    return d
}

// Same headroom for every chart, so the line always starts at the same height.
const yMax = spec.start.value * 1.105
const y = (v) => bottom - (v / yMax) * (bottom - chartTop)
const points = trendPoints(spec.start.value, spec.end.value, spec.seed ?? 1).map(
    ({ t, v }) => ({ x: left + t * (right - left), y: y(v) }),
)
const curve = smoothPath(points)
// End label sits above the curve along its whole width (label is ~90 units wide).
const endLabelY =
    Math.min(...points.filter((p) => p.x >= right - 120).map((p) => p.y)) - 16
const first = points[0]
const last = points[points.length - 1]
const grid = [1, 2, 3]
    .map((i) => chartTop + ((bottom - chartTop) * i) / 4)
    .map((gy) => `M${left} ${gy.toFixed(1)}H${right}`)
    .join(' ')

const escape = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const headline = String(spec.headline)
const headlineSuffix = headline.endsWith('×') ? '×' : ''
const headlineMain = headlineSuffix ? headline.slice(0, -1) : headline

const html = `<!doctype html><meta charset="utf-8">
<style>
@font-face{font-family:Cal;src:url(data:font/ttf;base64,${font}) format('truetype');font-weight:100 900}
body{margin:0;background:${theme.background}}
svg{display:block;font-family:Cal;fill:${theme.foreground}}
</style>
<svg id="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
<defs>
<linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${theme.line}" stop-opacity=".26"/><stop offset="1" stop-color="${theme.line}" stop-opacity=".02"/></linearGradient>
</defs>
<rect x="${cardInset}" y="${cardInset}" width="${W - 2 * cardInset}" height="${H - 2 * cardInset}" rx="15.5" fill="${theme.card}" stroke="${theme.border}"/>
<image href="data:image/webp;base64,${logo}" x="${left}" y="${top}" width="129.4" height="28"/>
<text id="title" x="${left}" y="${top + 86}" font-size="48" font-weight="500" letter-spacing="-.3">${escape(spec.title)}</text>
<text id="subtitle" x="${left}" y="${top + 124}" font-size="24" font-weight="300" fill="${theme.muted}">${escape(spec.subtitle)}</text>
<g fill="${theme.accent}" font-weight="${headlineWeight}" font-size="${headlineSize}" letter-spacing="-1">
<text id="headline-main" text-anchor="end">${escape(headlineMain)}</text>
<text id="headline-suffix" text-anchor="end">${escape(headlineSuffix)}</text>
</g>
<path d="${grid}" fill="none" stroke="${theme.border}"/>
<path d="M${left} ${bottom}H${right}" stroke="#363636"/>
<path d="${curve} V${bottom} H${left} Z" fill="url(#area)"/>
<g stroke="${theme.line}" stroke-width="2.5" fill="${theme.card}">
<path d="${curve}" fill="none"/>
<circle cx="${first.x}" cy="${first.y}" r="4.25"/>
<circle cx="${last.x}" cy="${last.y}" r="4.25"/>
</g>
<g font-size="24" font-weight="500" stroke="${theme.card}" stroke-width="4" paint-order="stroke">
<text x="${first.x + 15}" y="${first.y - 8}">${escape(spec.start.label)}</text>
<text x="${last.x - 15}" y="${endLabelY}" text-anchor="end">${escape(spec.end.label)}</text>
</g>
</svg>
<script>
document.fonts.ready.then(() => {
  // Headline: right edge on the padding line, bottom on the subtitle baseline;
  // a trailing × sits on the same baseline as the digits.
  const main = document.getElementById('headline-main')
  const suffix = document.getElementById('headline-suffix')
  const right = ${right}
  const ctx = document.createElement('canvas').getContext('2d')
  const baseline = ${top + 124}
  ctx.font = '${headlineWeight} ${headlineSize}px Cal'
  ctx.letterSpacing = '-1px'
  let mainRight = right
  if (suffix.textContent) {
    const ink = ctx.measureText(suffix.textContent)
    // Ink bottom of × on the digits' baseline, ink right edge on the padding line.
    suffix.setAttribute('text-anchor', 'start')
    suffix.setAttribute('x', right - ink.actualBoundingBoxRight)
    suffix.setAttribute('y', baseline - ink.actualBoundingBoxDescent)
    mainRight = right - ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft - 6
  }
  const mainInk = ctx.measureText(main.textContent)
  main.setAttribute('text-anchor', 'start')
  main.setAttribute('x', mainRight - mainInk.actualBoundingBoxRight)
  main.setAttribute('y', baseline)
  document.body.dataset.ready = '1'
})
</script>`

const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 3 })
await page.setContent(html)
await page.waitForSelector('body[data-ready="1"]')
await page.locator('#chart').screenshot({ path: output })
await browser.close()
process.stdout.write(`${output}\n`)
