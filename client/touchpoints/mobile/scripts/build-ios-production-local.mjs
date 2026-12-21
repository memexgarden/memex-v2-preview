/* oxlint-disable no-console */
import { cpus, tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IOSConfig } from '@expo/config-plugins'
import {
    getMobileAppReleaseVersion,
    readReleaseVersionConfigSync,
} from '../../../../scripts/build-tools/release-version.mjs'
import { PRODUCTION_ENV_PROFILE, withEnvProfile } from './env-profile.mjs'
import { withMobileBuildResourceLimits } from './build-resource-limits.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const iosRoot = path.join(projectRoot, 'ios')
const credentialsPath = path.join(projectRoot, 'credentials.json')
const repoRoot = path.resolve(projectRoot, '..', '..', '..')
const artifactPath = path.join(
    repoRoot,
    'dist',
    'client',
    'mobile',
    'memex-production.ipa',
)
const localBuildNumberPath = path.join(projectRoot, '.local-ios-build-number')
const localPodfileHashPath = path.join(projectRoot, '.local-ios-podfile-sha256')

const args = process.argv.slice(2)

function printUsage() {
    console.log(`Usage: node scripts/build-ios-production-local.mjs [options]

Build a production IPA with Expo prebuild and an incremental local Xcode archive.

Options:
  --help                 Show this help.
  --env-ready            Internal flag used after EAS production env loading.
  --prepare-only         Generate/sync native files and signing configuration, then stop.

Environment:
  IOS_BUILD_NUMBER      Explicit build number. Otherwise the next local/EAS number is used.
  MEMEX_MOBILE_BUILD_JOBS  Xcode concurrency. Defaults to the available CPU count.
  MEMEX_MOBILE_BUILD_NICE_LEVEL  Scheduler priority. Defaults to 0 for release builds.
`)
}

if (args.includes('--help')) {
    printUsage()
    process.exit(0)
}

function shellQuote(value) {
    return `'${value.replaceAll("'", "'\\''")}'`
}

function run(
    command,
    commandArgs,
    { cwd = projectRoot, env, capture = false, secretArgument } = {},
) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, commandArgs, {
            cwd,
            env,
            stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
            shell: false,
        })

        let stdout = ''
        let stderr = ''
        if (capture) {
            child.stdout.on('data', (chunk) => {
                stdout += chunk
            })
            child.stderr.on('data', (chunk) => {
                stderr += chunk
            })
        }

        child.on('error', reject)
        child.on('close', (code, signal) => {
            if (code === 0) {
                resolve({ stdout, stderr })
                return
            }

            const detail = signal
                ? `terminated by ${signal}`
                : `exited with code ${code}`
            const displayArgs = commandArgs.map((arg) =>
                arg === secretArgument ? '[REDACTED]' : arg,
            )
            reject(
                new Error(
                    `${command} ${displayArgs.join(' ')} ${detail}${
                        stderr.trim() ? `\n${stderr.trim()}` : ''
                    }`,
                ),
            )
        })
    })
}

function extractPlistValue(plistXml, keyPath) {
    const result = spawnSync(
        '/usr/bin/plutil',
        ['-extract', keyPath, 'raw', '-o', '-', '-'],
        {
            input: plistXml,
            encoding: 'utf8',
        },
    )

    if (result.status !== 0) {
        throw new Error(
            `Unable to read ${keyPath} from a provisioning profile: ${result.stderr}`,
        )
    }

    return result.stdout.trim()
}

function readProvisioningProfile(profilePath) {
    const result = spawnSync(
        '/usr/bin/security',
        ['cms', '-D', '-i', profilePath],
        {
            encoding: 'utf8',
        },
    )

    if (result.status !== 0) {
        throw new Error(
            `Unable to decode provisioning profile ${profilePath}: ${result.stderr}`,
        )
    }

    const plistXml = result.stdout
    const applicationIdentifier = extractPlistValue(
        plistXml,
        'Entitlements.application-identifier',
    )

    return {
        bundleIdentifier: applicationIdentifier.replace(/^[^.]+\./u, ''),
        name: extractPlistValue(plistXml, 'Name'),
        teamId: extractPlistValue(plistXml, 'TeamIdentifier.0'),
        uuid: extractPlistValue(plistXml, 'UUID'),
    }
}

function readCredentials() {
    if (!existsSync(credentialsPath)) {
        throw new Error(
            `Missing ${credentialsPath}. Download local iOS credentials with ` +
                '`pnpm dlx eas-cli@latest credentials --platform ios` first.',
        )
    }

    const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'))
    const targets = Object.entries(credentials.ios ?? {})
    if (targets.length === 0) {
        throw new Error(`No iOS targets were found in ${credentialsPath}.`)
    }

    return targets.map(([targetName, targetCredentials]) => {
        const profilePath = path.resolve(
            projectRoot,
            targetCredentials.provisioningProfilePath,
        )
        const certificatePath = path.resolve(
            projectRoot,
            targetCredentials.distributionCertificate.path,
        )

        if (!existsSync(profilePath) || !existsSync(certificatePath)) {
            throw new Error(
                `Missing local signing material for ${targetName}: ${profilePath} or ${certificatePath}`,
            )
        }

        return {
            targetName,
            certificatePath,
            certificatePassword:
                targetCredentials.distributionCertificate.password,
            profilePath,
            profile: readProvisioningProfile(profilePath),
        }
    })
}

function createBuildEnvironment() {
    const env = withEnvProfile({
        env: {
            ...process.env,
            EXPO_MOBILE_APP_PLATFORM: 'ios',
            EAS_BUILD_PLATFORM: 'ios',
            EAS_BUILD_NO_EXPO_GO_WARNING:
                process.env.EAS_BUILD_NO_EXPO_GO_WARNING ?? 'true',
            NPM_CONFIG_LEGACY_PEER_DEPS: 'true',
            USE_FRAMEWORKS: process.env.USE_FRAMEWORKS ?? 'static',
            MEMEX_MOBILE_BUILD_JOBS:
                process.env.MEMEX_MOBILE_BUILD_JOBS ??
                String(Math.max(2, cpus().length)),
            MEMEX_MOBILE_BUILD_NICE_LEVEL:
                process.env.MEMEX_MOBILE_BUILD_NICE_LEVEL ?? '0',
        },
        cwd: projectRoot,
        profile: PRODUCTION_ENV_PROFILE,
    })

    return withMobileBuildResourceLimits(env)
}

async function runWithExpoProductionEnvironment() {
    if (args.includes('--env-ready')) {
        return false
    }

    const delegatedArgs = args
        .filter((argument) => argument !== '--env-ready')
        .map(shellQuote)
        .join(' ')
    const command = `${shellQuote(process.execPath)} ${shellQuote(
        __filename,
    )}${delegatedArgs ? ` ${delegatedArgs}` : ''} --env-ready`
    const result = await run(
        'pnpm',
        [
            'dlx',
            'eas-cli@latest',
            'env:exec',
            'production',
            command,
            '--non-interactive',
        ],
        { env: process.env },
    )

    return result
}

async function getNextBuildNumber(env) {
    const explicitValue = process.env.IOS_BUILD_NUMBER?.trim()
    if (explicitValue) {
        if (!/^\d+$/u.test(explicitValue)) {
            throw new Error(
                `IOS_BUILD_NUMBER must be an integer, got ${explicitValue}`,
            )
        }
        return explicitValue
    }

    const result = await run(
        'pnpm',
        [
            'dlx',
            'eas-cli@latest',
            'build:version:get',
            '--platform',
            'ios',
            '--profile',
            'production',
            '--json',
            '--non-interactive',
        ],
        { env, capture: true },
    )
    const match = result.stdout.match(/\{\s*"buildNumber"\s*:\s*"(\d+)"/u)
    if (!match) {
        throw new Error(
            `Could not read the iOS build number from EAS output:\n${result.stdout}`,
        )
    }

    const remoteBuildNumber = Number(match[1])
    const localBuildNumber = existsSync(localBuildNumberPath)
        ? Number(readFileSync(localBuildNumberPath, 'utf8').trim())
        : 0
    const nextBuildNumber = Math.max(remoteBuildNumber, localBuildNumber) + 1
    return String(nextBuildNumber)
}

function persistBuildNumber(buildNumber) {
    writeFileSync(localBuildNumberPath, `${buildNumber}\n`, { mode: 0o600 })
}

async function prepareNativeProject(env) {
    const workspacePath = path.join(iosRoot, 'Memex.xcworkspace')

    console.log(
        existsSync(workspacePath)
            ? 'Reusing the generated Expo iOS workspace.'
            : 'Generating the Expo iOS workspace once with prebuild.',
    )
    await run(
        'pnpm',
        [
            'exec',
            'expo',
            'prebuild',
            '--platform',
            'ios',
            '--no-install',
            // Keeps the workspace for incremental builds. After an Expo SDK
            // upgrade, regenerate it once with `expo prebuild --clean`.
            '--no-clean',
        ],
        { env },
    )

    const podfilePath = path.join(iosRoot, 'Podfile')
    const podfileLockPath = path.join(iosRoot, 'Podfile.lock')
    const podsManifestPath = path.join(iosRoot, 'Pods', 'Manifest.lock')
    const podfileHash = existsSync(podfilePath)
        ? createHash('sha256').update(readFileSync(podfilePath)).digest('hex')
        : null
    const cachedPodfileHash = existsSync(localPodfileHashPath)
        ? readFileSync(localPodfileHashPath, 'utf8').trim()
        : null
    const locksMatch =
        existsSync(podfileLockPath) &&
        existsSync(podsManifestPath) &&
        readFileSync(podfileLockPath).equals(readFileSync(podsManifestPath))

    if (podfileHash && podfileHash === cachedPodfileHash && locksMatch) {
        console.log('Reusing the existing CocoaPods installation.')
        return
    }

    console.log('Synchronizing CocoaPods incrementally.')
    await run('pod', ['install', `--project-directory=${iosRoot}`], { env })
    if (podfileHash) {
        writeFileSync(localPodfileHashPath, `${podfileHash}\n`, { mode: 0o600 })
    }
}

async function createSigningKeychain(signingTargets, env) {
    const keychainPath = path.join(
        tmpdir(),
        `memex-local-build-${randomUUID()}.keychain-db`,
    )
    const keychainPassword = randomUUID()
    const originalKeychainPaths = readKeychainPaths()

    try {
        await run(
            'security',
            ['create-keychain', '-p', keychainPassword, keychainPath],
            {
                env,
                secretArgument: keychainPassword,
            },
        )
        await run(
            'security',
            ['set-keychain-settings', '-lut', '21600', keychainPath],
            {
                env,
            },
        )
        await run(
            'security',
            ['unlock-keychain', '-p', keychainPassword, keychainPath],
            {
                env,
                secretArgument: keychainPassword,
            },
        )
        await setKeychainSearchList(
            [keychainPath, ...originalKeychainPaths],
            env,
        )

        const importedCertificates = new Set()
        for (const target of signingTargets) {
            if (importedCertificates.has(target.certificatePath)) {
                continue
            }

            await run(
                'security',
                [
                    'import',
                    target.certificatePath,
                    '-k',
                    keychainPath,
                    '-P',
                    target.certificatePassword,
                    '-T',
                    '/usr/bin/codesign',
                    '-T',
                    '/usr/bin/security',
                ],
                { env, secretArgument: target.certificatePassword },
            )
            importedCertificates.add(target.certificatePath)
        }

        await run(
            'security',
            [
                'set-key-partition-list',
                '-S',
                'apple-tool:,apple:,codesign:',
                '-s',
                '-k',
                keychainPassword,
                keychainPath,
            ],
            { env, secretArgument: keychainPassword },
        )

        const identityResult = spawnSync(
            'security',
            ['find-identity', '-v', '-p', 'codesigning', keychainPath],
            { encoding: 'utf8' },
        )
        const certificateCommonName =
            identityResult.stdout.match(/"([^"]+)"/u)?.[1]
        if (!certificateCommonName) {
            throw new Error(
                `No code-signing identity was found in ${keychainPath}: ${identityResult.stdout}`,
            )
        }

        const profilesDirectory = path.join(
            process.env.HOME ?? '',
            'Library/MobileDevice/Provisioning Profiles',
        )
        mkdirSync(profilesDirectory, { recursive: true })
        for (const target of signingTargets) {
            const installedProfilePath = path.join(
                profilesDirectory,
                `${target.profile.uuid}.mobileprovision`,
            )
            if (!existsSync(installedProfilePath)) {
                copyFileSync(target.profilePath, installedProfilePath)
            }
        }

        return {
            certificateCommonName,
            keychainPassword,
            keychainPath,
            originalKeychainPaths,
        }
    } catch (error) {
        await restoreKeychainSearchList(originalKeychainPaths, env)
        await deleteKeychain(keychainPath, env)
        throw error
    }
}

function readKeychainPaths() {
    const result = spawnSync('security', ['list-keychains', '-d', 'user'], {
        encoding: 'utf8',
    })
    return [...result.stdout.matchAll(/"([^"]+)"/gu)].map((match) => match[1])
}

async function setKeychainSearchList(keychainPaths, env) {
    if (keychainPaths.length === 0) {
        return
    }
    await run(
        'security',
        ['list-keychains', '-d', 'user', '-s', ...keychainPaths],
        {
            env,
        },
    )
}

async function restoreKeychainSearchList(keychainPaths, env) {
    if (keychainPaths.length === 0) {
        return
    }
    try {
        await setKeychainSearchList(keychainPaths, env)
    } catch {
        console.warn('Unable to restore the previous keychain search list')
    }
}

async function deleteKeychain(keychainPath, env) {
    try {
        await run('security', ['delete-keychain', keychainPath], { env })
    } catch {
        console.warn(`Unable to remove temporary keychain ${keychainPath}`)
    }
}

function configureSigning(signingTargets, certificateCommonName) {
    for (const target of signingTargets) {
        IOSConfig.ProvisioningProfile.setProvisioningProfileForPbxproj(
            projectRoot,
            {
                targetName: target.targetName,
                profileName: target.profile.name,
                appleTeamId: target.profile.teamId,
                buildConfiguration: 'Release',
                codeSignIdentity: certificateCommonName,
            },
        )
    }
}

function findNativeTargetPlists(directory) {
    const paths = []
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const entryPath = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            if (entry.name === 'Pods' || entry.name === 'build') {
                continue
            }
            paths.push(...findNativeTargetPlists(entryPath))
        } else if (
            entry.name === 'Info.plist' ||
            entry.name.endsWith('-Info.plist')
        ) {
            paths.push(entryPath)
        }
    }
    return paths
}

function setPlistString(plistPath, key, value) {
    const replaceResult = spawnSync(
        '/usr/bin/plutil',
        ['-replace', key, '-string', value, plistPath],
        { encoding: 'utf8' },
    )
    if (replaceResult.status === 0) {
        return
    }

    const insertResult = spawnSync(
        '/usr/bin/plutil',
        ['-insert', key, '-string', value, plistPath],
        { encoding: 'utf8' },
    )
    if (insertResult.status !== 0) {
        throw new Error(
            `Unable to set ${key} in ${plistPath}: ${insertResult.stderr}`,
        )
    }
}

function updateNativeVersions(appVersion, buildNumber) {
    for (const infoPlistPath of findNativeTargetPlists(iosRoot)) {
        const bundleIdentifierResult = spawnSync(
            '/usr/bin/plutil',
            ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', infoPlistPath],
            { encoding: 'utf8' },
        )
        const bundleIdentifier = bundleIdentifierResult.stdout?.trim()
        const hasVersionResult = spawnSync(
            '/usr/bin/plutil',
            [
                '-extract',
                'CFBundleShortVersionString',
                'raw',
                '-o',
                '-',
                infoPlistPath,
            ],
            { encoding: 'utf8' },
        )
        const isNativeTargetInfoPlist =
            bundleIdentifier?.startsWith('garden.memex.go.main') ||
            bundleIdentifier === '$(PRODUCT_BUNDLE_IDENTIFIER)' ||
            hasVersionResult.status === 0

        if (!isNativeTargetInfoPlist) {
            continue
        }

        setPlistString(infoPlistPath, 'CFBundleShortVersionString', appVersion)
        setPlistString(infoPlistPath, 'CFBundleVersion', buildNumber)
    }
}

// EAS Build writes the update channel into the native project. A local archive
// must do the same, or the update server rejects every update check.
function setUpdateChannel() {
    const easConfig = JSON.parse(
        readFileSync(path.join(projectRoot, 'eas.json'), 'utf8'),
    )
    const expoPlistPath = path.join(
        iosRoot,
        'Memex',
        'Supporting',
        'Expo.plist',
    )
    const result = spawnSync(
        '/usr/bin/plutil',
        [
            '-replace',
            'EXUpdatesRequestHeaders',
            '-json',
            JSON.stringify({
                'expo-channel-name': easConfig.build.production.channel,
            }),
            expoPlistPath,
        ],
        { encoding: 'utf8' },
    )
    if (result.status !== 0) {
        throw new Error(
            `Unable to set the update channel in ${expoPlistPath}: ${result.stderr}`,
        )
    }
}

function plistEscape(value) {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;')
}

function writeExportOptions(signingTargets, exportOptionsPath) {
    const profiles = signingTargets
        .map(
            (target) =>
                `        <key>${plistEscape(target.profile.bundleIdentifier)}</key>\n        <string>${plistEscape(target.profile.uuid)}</string>`,
        )
        .join('\n')
    const contents = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>method</key>
    <string>app-store</string>
    <key>signingStyle</key>
    <string>manual</string>
    <key>provisioningProfiles</key>
    <dict>
${profiles}
    </dict>
</dict>
</plist>
`
    writeFileSync(exportOptionsPath, contents, { mode: 0o600 })
}

async function archiveAndExport({
    appVersion,
    buildNumber,
    signingTargets,
    keychainPath,
    env,
}) {
    const buildRoot = path.join(repoRoot, 'build', 'client', 'mobile', 'ios')
    const archiveRoot = path.join(buildRoot, 'archives')
    const exportRoot = path.join(buildRoot, 'exports')
    mkdirSync(archiveRoot, { recursive: true })
    mkdirSync(exportRoot, { recursive: true })

    const archivePath = path.join(
        archiveRoot,
        `Memex-${appVersion}-${buildNumber}.xcarchive`,
    )
    const exportPath = path.join(
        exportRoot,
        `Memex-${appVersion}-${buildNumber}`,
    )
    const exportOptionsPath = path.join(
        exportRoot,
        `export-options-${appVersion}-${buildNumber}.plist`,
    )
    const keychainFlag = `OTHER_CODE_SIGN_FLAGS=--keychain ${keychainPath}`

    writeExportOptions(signingTargets, exportOptionsPath)

    await run(
        'xcodebuild',
        [
            '-workspace',
            path.join(iosRoot, 'Memex.xcworkspace'),
            '-scheme',
            'Memex',
            '-configuration',
            'Release',
            '-destination',
            'generic/platform=iOS',
            '-archivePath',
            archivePath,
            keychainFlag,
            `CODE_SIGN_KEYCHAIN_SEARCH_PATHS=${keychainPath}`,
            // The share extension generates its Info.plist, so its build
            // number comes from this setting and must match the app's.
            `CURRENT_PROJECT_VERSION=${buildNumber}`,
            'archive',
        ],
        { env },
    )

    await run(
        'xcodebuild',
        [
            '-quiet',
            '-exportArchive',
            '-archivePath',
            archivePath,
            '-exportOptionsPlist',
            exportOptionsPath,
            '-exportPath',
            exportPath,
            keychainFlag,
            `CODE_SIGN_KEYCHAIN_SEARCH_PATHS=${keychainPath}`,
        ],
        { env },
    )

    const ipaPath = readdirSync(exportPath)
        .filter((entry) => entry.endsWith('.ipa'))
        .map((entry) => path.join(exportPath, entry))[0]
    if (!ipaPath) {
        throw new Error(
            `Xcode export completed without an IPA in ${exportPath}`,
        )
    }

    mkdirSync(path.dirname(artifactPath), { recursive: true })
    copyFileSync(ipaPath, artifactPath)
    console.log(`Production IPA written to ${artifactPath}`)
}

async function destroyKeychain(keychain, env) {
    if (!keychain) {
        return
    }

    await restoreKeychainSearchList(keychain.originalKeychainPaths, env)
    await deleteKeychain(keychain.keychainPath, env)
}

async function main() {
    const delegated = await runWithExpoProductionEnvironment()
    if (delegated) {
        return
    }

    const env = createBuildEnvironment()
    const releaseConfig = readReleaseVersionConfigSync()
    const appVersion = getMobileAppReleaseVersion(releaseConfig, 'ios')
    const buildNumber = await getNextBuildNumber(env)
    const signingTargets = readCredentials()

    console.log(`Preparing iOS ${appVersion} build ${buildNumber}.`)
    await prepareNativeProject(env)

    let keychain
    try {
        keychain = await createSigningKeychain(signingTargets, env)
        configureSigning(signingTargets, keychain.certificateCommonName)
        updateNativeVersions(appVersion, buildNumber)
        setUpdateChannel()
        if (args.includes('--prepare-only')) {
            console.log('Native iOS preparation complete; archive skipped.')
            return
        }
        await archiveAndExport({
            appVersion,
            buildNumber,
            signingTargets,
            keychainPath: keychain.keychainPath,
            env,
        })
        persistBuildNumber(buildNumber)
    } finally {
        await destroyKeychain(keychain, env)
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
})
