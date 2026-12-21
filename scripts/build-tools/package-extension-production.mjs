/* oxlint-disable no-console */
import { execFileSync } from 'node:child_process'
import { access, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const productionExtensionDir = path.join(repoRoot, 'dist/client/extension')
const productionExtensionZip = path.join(
    repoRoot,
    'dist/release/extension/extension-production.zip',
)
const forbiddenFileNames = new Set([
    'content-script-ui.dev.js',
    'content-script-ui-dev.css',
    'content-script-ui.dev.version.json',
])
const forbiddenContentMarkers = [
    'memexHotUiVersion',
    'setupHotUiReload',
    'content-script-ui.dev.js',
]

async function getOutputFiles(directory, relativeDirectory = '') {
    const entries = await readdir(directory, { withFileTypes: true })
    const files = []

    for (const entry of entries) {
        const relativePath = path.join(relativeDirectory, entry.name)
        const absolutePath = path.join(directory, entry.name)

        if (entry.isDirectory()) {
            files.push(...(await getOutputFiles(absolutePath, relativePath)))
        } else if (entry.isFile()) {
            files.push(relativePath)
        }
    }

    return files
}

async function validateProductionExtensionDirectory() {
    await access(productionExtensionDir)

    const manifestPath = path.join(productionExtensionDir, 'manifest.json')
    const contentScriptPath = path.join(
        productionExtensionDir,
        'content-script.js',
    )
    const [manifestContent, contentScript, files] = await Promise.all([
        readFile(manifestPath, 'utf8'),
        readFile(contentScriptPath, 'utf8'),
        getOutputFiles(productionExtensionDir),
    ])
    const manifest = JSON.parse(manifestContent)
    const csp = manifest.content_security_policy?.extension_pages ?? ''

    if (files.some((file) => forbiddenFileNames.has(path.basename(file)))) {
        throw new Error(
            'Production extension output contains development UI files',
        )
    }

    if (manifest.name !== 'Memex') {
        throw new Error(
            `Expected production extension name "Memex", received "${manifest.name}"`,
        )
    }

    const allowedLocalConnectSources = [
        'http://localhost:*',
        'http://127.0.0.1:*',
        'http://[::1]:*',
        'ws://localhost:*',
        'ws://127.0.0.1:*',
        'ws://[::1]:*',
    ]
    const unexpectedLocalCsp = allowedLocalConnectSources.reduce(
        (value, source) => value.replaceAll(source, ''),
        csp,
    )
    if (/localhost|127\.0\.0\.1|\[::1\]/.test(unexpectedLocalCsp)) {
        throw new Error(
            'Production extension CSP contains unapproved local origins',
        )
    }

    if (
        forbiddenContentMarkers.some((marker) => contentScript.includes(marker))
    ) {
        throw new Error(
            'Production content script contains development hot-reload code',
        )
    }
}

async function main() {
    await validateProductionExtensionDirectory()
    await mkdir(path.dirname(productionExtensionZip), { recursive: true })
    await rm(productionExtensionZip, { force: true })
    execFileSync('zip', ['-r', productionExtensionZip, '.', '-x', '*.map'], {
        cwd: productionExtensionDir,
        stdio: 'inherit',
    })
    console.log(
        `Created production extension archive: ${productionExtensionZip}`,
    )
}

main().catch((error) => {
    console.error('Failed to package production extension:', error)
    process.exit(1)
})
