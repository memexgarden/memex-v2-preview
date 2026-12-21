import { readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const launcherDir = path.dirname(fileURLToPath(import.meta.url))
export const MANIFEST_PATH = path.join(launcherDir, 'manifest.json')

const PLATFORM_MAP = {
    'darwin:arm64': 'darwin-arm64',
    'linux:x64': 'linux-amd64',
    'linux:arm64': 'linux-arm64',
}

export function detectPlatform(
    platform = process.platform,
    arch = process.arch,
) {
    const key = `${platform}:${arch}`
    const resolved = PLATFORM_MAP[key]
    if (!resolved) {
        throw new Error(
            `Unsupported platform "${key}". Supported platforms: ${Object.values(PLATFORM_MAP).join(', ')}.`,
        )
    }
    return resolved
}

let cachedManifest = null

export async function loadManifest() {
    if (!cachedManifest) {
        cachedManifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
    }
    return cachedManifest
}

export function resolveProgramEntry(manifest, programName, platform) {
    const program = manifest.programs[programName]
    if (!program) {
        const known = Object.keys(manifest.programs).join(', ')
        throw new Error(
            `Unknown program "${programName}". Available programs: ${known}`,
        )
    }
    const target = program.platforms[platform]
    if (!target) {
        throw new Error(
            `Program "${programName}" has no artifact for platform "${platform}"`,
        )
    }
    return {
        name: programName,
        version: program.version,
        source: program.source,
        format: program.format,
        stripComponents: program.stripComponents ?? 0,
        binaryFilename: program.binaryFilename ?? null,
        optional: program.optional === true,
        binaries: program.binaries ?? {},
        url: target.url,
        sha256: target.sha256,
        platform,
    }
}

export function programInstallDir(cacheDir, entry) {
    return path.join(cacheDir, entry.name, entry.version, entry.platform)
}

export function programBinaryPath(cacheDir, entry, binaryName = entry.name) {
    const relativePath = entry.binaries[binaryName]
    if (!relativePath) {
        throw new Error(
            `Program "${entry.name}" does not define binary "${binaryName}"`,
        )
    }
    return path.join(programInstallDir(cacheDir, entry), relativePath)
}

export function listManifestPrograms(manifest, { includeOptional = true } = {}) {
    return Object.entries(manifest.programs)
        .filter(([, entry]) => includeOptional || !entry.optional)
        .map(([name]) => name)
}
