import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
    buildAppShellManifestFromDist,
    readWebsiteEntryAssets,
    readDashboardAskAssets,
    renderAppShell,
} from './app-shell-manifest.mjs'
import {
    writeMobileSavedPageShell,
    writeMobileSidebarShell,
} from './mobile-saved-page-shell.mjs'

const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)
// Same variable the Vite builds use to move the web output.
const outputDirectory = path.resolve(
    repoRoot,
    'client',
    process.env.MEMEX_WEB_OUT_DIR?.trim() || '../dist/client/web-self-hosted',
)
const entry = await readWebsiteEntryAssets(
    outputDirectory,
    'web-app',
    'manifest',
)
const ask = await readDashboardAskAssets(
    outputDirectory,
    'web-app',
    entry,
    'manifest',
)

const template = await readFile(
    path.join(
        repoRoot,
        'client/touchpoints/self-hosting/web/index.template.html',
    ),
    'utf8',
)
await writeFile(
    path.join(outputDirectory, 'index.html'),
    renderAppShell(template, entry),
)
await writeFile(
    path.join(outputDirectory, 'dashboard-ask.html'),
    renderAppShell(template, entry, ask),
)
const versionPayload = JSON.parse(
    await readFile(path.join(outputDirectory, 'version.json'), 'utf8'),
)
const releaseVersion = versionPayload.version ?? 'self-hosted'
const appShellManifest = await buildAppShellManifestFromDist({
    outDir: outputDirectory,
    shellPath: 'index.html',
    target: 'web-app',
    manifestName: 'manifest',
    releaseVersion,
})
await mkdir(path.join(outputDirectory, 'app-shell'), { recursive: true })
await writeFile(
    path.join(outputDirectory, 'app-shell', 'manifest.json'),
    `${JSON.stringify(appShellManifest, null, 4)}\n`,
)
await writeMobileSavedPageShell(outputDirectory)
await writeMobileSidebarShell(outputDirectory)
await rm(path.join(outputDirectory, '.vite'), { recursive: true, force: true })
