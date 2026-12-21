#!/usr/bin/env node
/* global fetch, process */

import { execFileSync } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { URL, fileURLToPath } from 'node:url'

import {
    defaultOpenHandsBrowserProfile,
    resolveOpenHandsBrowserExecutable,
    runDirectOpenHandsRoute,
} from './openhands-direct-runtime.mjs'
import { requireManagedLocalE2EEnvironment } from './local-managed-environment.mjs'
import { assertRouteMutationContracts } from './route-mutation-contracts.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE_ROOT = path.resolve(SCRIPT_DIR, '../../..')
const managedEnvironment = requireManagedLocalE2EEnvironment()
const APP_BASE_URL = managedEnvironment.appBaseUrl
const PROFILE_DIR =
    managedEnvironment.browserProfile ??
    process.env.UI_E2E_OPENHANDS_BROWSER_PROFILE ??
    defaultOpenHandsBrowserProfile(WORKSPACE_ROOT, 'persistent-auth')
const HOST_PROFILE_DIR = PROFILE_DIR
const EXTENSION_BUILD_PATH = path.resolve(
    WORKSPACE_ROOT,
    process.env.UI_E2E_EXTENSION_BUILD_PATH ?? 'dist/client/extension',
)
const EXTENSION_ID = extensionIdFromManifest(EXTENSION_BUILD_PATH)
const EXTENSION_BROWSER_EXECUTABLE = resolveOpenHandsBrowserExecutable()
const EXTENSION_BROWSER_LAUNCHER = path.join(
    SCRIPT_DIR,
    'openhands-chrome-for-testing-launcher.sh',
)
const BROWSER_USER_AGENT =
    process.env.UI_E2E_BROWSER_USER_AGENT ??
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const DEFAULT_CASE_CATALOG_PATHS = [
    'testing/e2e/routes/save-website.extension.cases.json',
    'testing/e2e/routes/save-content-types.extension.cases.json',
    'testing/e2e/routes/youtube-save-video.extension.cases.json',
    'testing/e2e/routes/youtube-screenshot-note.extension.cases.json',
    'testing/e2e/routes/x-native-save.extension.cases.json',
    'testing/e2e/routes/x-image-ai-summary.extension.cases.json',
    'testing/e2e/routes/x-video-transcript.extension.cases.json',
    'testing/e2e/routes/reddit-save-post.extension.cases.json',
    'testing/e2e/routes/linkedin-save-post.extension.cases.json',
    'testing/e2e/routes/tag-pages.extension.cases.json',
]
const CASE_CATALOG_PATHS = process.env.UI_E2E_EXTENSION_CASE_CATALOGS
    ? process.env.UI_E2E_EXTENSION_CASE_CATALOGS.split(',')
          .map((catalogPath) => catalogPath.trim())
          .filter(Boolean)
    : DEFAULT_CASE_CATALOG_PATHS

assertExtensionBuild()
assertAuthenticatedProfilePrerequisite()
await requireHealthyEndpoint(
    `${APP_BASE_URL}/dashboard`,
    'authenticated web app',
)

const runId = randomUUID()
const expectsInstallAuth = !isExtensionInstalledInProfile()
const selectedCaseIds = new Set(
    (process.env.UI_E2E_EXTENSION_CASES ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
)
const catalogCases = loadCatalogCases()
    .filter(
        (routeCase) =>
            selectedCaseIds.size === 0 || selectedCaseIds.has(routeCase.id),
    )
    .map((routeCase) => {
        if (!routeCase.resetFromSourceUrl) return routeCase
        if (
            typeof routeCase.expectedContentType !== 'string' ||
            typeof routeCase.inputs.hostUrl !== 'string'
        ) {
            throw new Error(
                `${routeCase.id} cannot derive a content reset without expectedContentType and hostUrl`,
            )
        }
        return {
            ...routeCase,
            contentEntityReset: {
                type: routeCase.expectedContentType,
                sourceUrl: routeCase.inputs.hostUrl,
            },
        }
    })
if (catalogCases.length === 0) {
    throw new Error('No extension cases matched UI_E2E_EXTENSION_CASES')
}
for (const routeCase of catalogCases) {
    const sourceKeys = isTagPagesCase(routeCase)
        ? ['hostUrlA', 'hostUrlB', 'hostUrlHotkey']
        : ['hostUrl']
    for (const key of sourceKeys) {
        const sourceUrl = new URL(routeCase.inputs[key])
        if (
            sourceUrl.protocol !== 'https:' ||
            ['localhost', '127.0.0.1', '[::1]'].includes(sourceUrl.hostname) ||
            /\.(example|test|invalid)$/.test(sourceUrl.hostname)
        ) {
            throw new Error(
                `${routeCase.id} requires a live public source for ${key}`,
            )
        }
    }
    assertRouteMutationContracts(
        loadRouteDefinition(routeCase.routeFile),
        storageVerificationsForCase(routeCase),
    )
    assertContentEntityResetDefinition(routeCase)
}
const suiteCases = catalogCases.map((routeCase, index) => ({
    ...routeCase,
    route_file: routeCase.routeFile,
    inputs: {
        ...routeCase.inputs,
        ...(isTagPagesCase(routeCase)
            ? { tagName: `Memex extension tag ${runId}` }
            : {}),
        appBaseUrl: APP_BASE_URL.replace(/\/$/, ''),
        extensionBuildPath: EXTENSION_BUILD_PATH,
        extensionId: EXTENSION_ID,
        installExtension: index === 0 ? 'true' : 'false',
    },
}))
const timestamp = new Date()
    .toISOString()
    .replaceAll(':', '-')
    .replaceAll('.', '-')
const configuredRunDirectory = process.env.UI_E2E_EXTENSION_RUN_DIRECTORY
if (configuredRunDirectory && !path.isAbsolute(configuredRunDirectory)) {
    throw new Error('UI_E2E_EXTENSION_RUN_DIRECTORY must be absolute')
}
const runDirectory = configuredRunDirectory
    ? path.resolve(configuredRunDirectory)
    : path.join(
          managedEnvironment.artifactRoot,
          'deterministic-extension',
          timestamp,
      )
if (
    path
        .relative(managedEnvironment.artifactRoot, runDirectory)
        .startsWith('..')
) {
    throw new Error(
        'UI_E2E_EXTENSION_RUN_DIRECTORY must be within UI_E2E_RUN_ARTIFACT_ROOT',
    )
}
const artifactDirectory = path.join(runDirectory, 'extension-suite')
const summaryPath = path.join(runDirectory, 'summary.json')

fs.mkdirSync(runDirectory, { recursive: true })

{
    const summary = {
        schemaVersion: 'ui-e2e.openhands-extension-suite-run/v1',
        scenarioId: 'extension-suite',
        startedWithFreshExtensionInstall: expectsInstallAuth,
        appBaseUrl: APP_BASE_URL,
        extensionBuildPath: path.relative(WORKSPACE_ROOT, EXTENSION_BUILD_PATH),
        cases: [],
        artifactDirectory: path.relative(WORKSPACE_ROOT, artifactDirectory),
    }
    for (const routeCase of suiteCases) {
        process.stdout.write(`extension suite: starting ${routeCase.id}\n`)
        const caseArtifactDirectory = path.join(artifactDirectory, routeCase.id)
        const baselineArtifactPath = path.join(
            caseArtifactDirectory,
            'content-storage-baseline.json',
        )
        let storageVerification = null
        let contentEntityReset = null
        let mediaEnrichmentVerification = null
        let agentChatVerification = null
        let tagStorageVerification = null
        let screenshotNoteStorageVerification = null
        const conversationId = null
        const workflowStartedAt = new Date().toISOString()
        let routeResult = null
        let passed = false
        let failedStep = null

        try {
            if (routeCase.contentEntityReset) {
                contentEntityReset = resetContentEntity(
                    routeCase.contentEntityReset,
                    path.join(
                        caseArtifactDirectory,
                        'content-entity-reset.json',
                    ),
                )
                if (contentEntityReset.passed !== true) {
                    throw new Error(
                        contentEntityReset.error ??
                            'Could not establish a clean content-entity state',
                    )
                }
            }
            if (routeCase.expectedContentType) {
                captureContentStorageBaseline(routeCase, baselineArtifactPath)
            }
            const screenshotNoteBaselineArtifactPath = path.join(
                caseArtifactDirectory,
                'screenshot-note-storage-baseline.json',
            )
            if (routeCase.requiresScreenshotNoteStorage) {
                captureScreenshotNoteStorageBaseline(
                    routeCase,
                    screenshotNoteBaselineArtifactPath,
                )
            }
            routeResult = await runDirectOpenHandsRoute({
                workspaceRoot: WORKSPACE_ROOT,
                routeFile: routeCase.route_file,
                artifactDirectory: caseArtifactDirectory,
                appBaseUrl: APP_BASE_URL,
                browserProfile: PROFILE_DIR,
                inputs: routeCase.inputs,
                browserArgs: extensionBrowserArguments(),
                browserExecutable: EXTENSION_BROWSER_LAUNCHER,
                environment: {
                    UI_E2E_CHROME_FOR_TESTING: EXTENSION_BROWSER_EXECUTABLE,
                    UI_E2E_CHROME_LAUNCH_LOG: path.join(
                        caseArtifactDirectory,
                        'chrome-launch.log',
                    ),
                },
                headed: process.env.UI_E2E_EXTENSION_HEADED === 'true',
            })
            passed =
                routeResult.status === 'passed' || routeResult.passed === true
            failedStep =
                routeResult.failedStep ??
                routeResult.failed_step ??
                routeResult.repairPacket?.failedStep ??
                routeResult.repair_packet?.failed_step ??
                null
            if (passed && routeCase.expectedContentType) {
                storageVerification = verifyCurrentContentStorage(
                    routeCase,
                    baselineArtifactPath,
                    path.join(
                        caseArtifactDirectory,
                        'content-storage-verification.json',
                    ),
                )
                passed = storageVerification.passed === true
            }
            if (routeResult && routeCase.requiresScreenshotNoteStorage) {
                screenshotNoteStorageVerification = verifyScreenshotNoteStorage(
                    routeCase,
                    screenshotNoteBaselineArtifactPath,
                    path.join(
                        caseArtifactDirectory,
                        'screenshot-note-storage-verification.json',
                    ),
                )
                if (passed) {
                    passed = screenshotNoteStorageVerification.passed === true
                }
            }
            if (passed && routeCase.requiresMediaEnrichment) {
                const contentEntityId =
                    storageVerification?.contentEntities?.[0]?.id
                if (typeof contentEntityId !== 'string' || !contentEntityId) {
                    throw new Error(
                        'The saved social post did not provide a content entity for enrichment verification',
                    )
                }
                mediaEnrichmentVerification = verifySocialMediaEnrichment(
                    contentEntityId,
                    path.join(
                        caseArtifactDirectory,
                        'social-media-enrichment-verification.json',
                    ),
                    routeCase.mediaExpectation,
                )
                passed = mediaEnrichmentVerification.passed === true
            }
            if (passed && routeCase.requiresAgentChatWorkflow) {
                const contentEntityId =
                    storageVerification?.contentEntities?.[0]?.id
                if (typeof contentEntityId !== 'string' || !contentEntityId) {
                    throw new Error(
                        'The extension Ask AI workflow did not persist a content entity to verify',
                    )
                }
                agentChatVerification = verifyAgentChatWorkflow(
                    contentEntityId,
                    routeCase.mediaExpectation,
                    workflowStartedAt,
                    path.join(
                        caseArtifactDirectory,
                        'agent-chat-workflow-verification.json',
                    ),
                    routeCase.agentChatExecutionCount,
                )
                passed = agentChatVerification.passed === true
            }
            if (isTagPagesCase(routeCase)) {
                tagStorageVerification = verifyTagStorage(
                    routeCase,
                    path.join(
                        caseArtifactDirectory,
                        'tag-storage-verification.json',
                    ),
                    passed ? undefined : 1_000,
                )
                if (passed) {
                    passed = tagStorageVerification.passed === true
                }
            }
            if (!passed && !failedStep) {
                failedStep =
                    storageVerification?.passed === false
                        ? {
                              id: 'verify-extension-content-storage',
                              type: 'storage_verification',
                              status: 'failed',
                              error:
                                  storageVerification.error ??
                                  'Expected this UI save to create a new user library entry and persist its required settings state',
                          }
                        : mediaEnrichmentVerification?.passed === false
                          ? {
                                id: 'verify-social-media-enrichment',
                                type: 'storage_verification',
                                status: 'failed',
                                error:
                                    mediaEnrichmentVerification.error ??
                                    'Expected the newly saved social post to complete media enrichment before its AI summary',
                            }
                          : agentChatVerification?.passed === false
                            ? {
                                  id: 'verify-extension-agent-chat-workflow',
                                  type: 'storage_verification',
                                  status: 'failed',
                                  error:
                                      agentChatVerification.error ??
                                      'Expected both Ask AI runs to read the current content entity',
                              }
                            : tagStorageVerification?.passed === false
                              ? {
                                    id: 'verify-extension-tag-storage',
                                    type: 'storage_verification',
                                    status: 'failed',
                                    error:
                                        tagStorageVerification.error ??
                                        'Expected the current tag action to persist the tag and both tagged pages',
                                }
                              : screenshotNoteStorageVerification?.passed ===
                                  false
                                ? {
                                      id: 'verify-extension-screenshot-note-storage',
                                      type: 'storage_verification',
                                      status: 'failed',
                                      error:
                                          screenshotNoteStorageVerification.error ??
                                          'Expected the saved YouTube note to retain its screenshot selector and stored image',
                                  }
                                : null
            }
        } catch (error) {
            passed = false
            failedStep = {
                id: 'extension-route-execution',
                type: 'route_execution',
                status: 'failed',
                error: message(error),
            }
        }
        summary.cases.push({
            id: routeCase.id,
            route: path.relative(WORKSPACE_ROOT, routeCase.route_file),
            status: passed ? 'passed' : 'failed',
            conversationId,
            artifactDirectory: path.relative(
                WORKSPACE_ROOT,
                caseArtifactDirectory,
            ),
            failedStep,
            video: routeResult?.video ?? null,
            videoError: routeResult?.videoError ?? null,
            contentEntityReset,
            storageVerification,
            mediaEnrichmentVerification,
            agentChatVerification,
            tagStorageVerification,
            screenshotNoteStorageVerification,
        })
        fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
        process.stdout.write(
            `extension suite: ${routeCase.id} ${passed ? 'passed' : 'failed'}${failedStep?.error ? `: ${failedStep.error}` : ''}\n`,
        )
    }
    summary.status = summary.cases.every(
        (routeCase) => routeCase.status === 'passed',
    )
        ? 'passed'
        : 'failed'
    summary.finishedAt = new Date().toISOString()
    summary.failedStep =
        summary.cases.find((routeCase) => routeCase.status === 'failed')
            ?.failedStep ?? null
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
    process.stdout.write(`summary: ${summaryPath}\n`)
    if (summary.status !== 'passed') {
        process.exitCode = 1
    }
}

function captureContentStorageBaseline(routeCase, artifactPath) {
    const report = runStorageVerification(
        [
            `--source-url=${routeCase.inputs.hostUrl}`,
            `--expected-content-type=${routeCase.expectedContentType}`,
            ...(routeCase.expectedExternalId
                ? [`--expected-external-id=${routeCase.expectedExternalId}`]
                : []),
            '--capture-baseline',
        ],
        artifactPath,
    )
    if (report.passed !== true) {
        throw new Error(
            report.error ??
                'Could not capture the pre-action content storage state',
        )
    }
}

function verifyCurrentContentStorage(
    routeCase,
    baselineArtifactPath,
    artifactPath,
) {
    return runStorageVerification(
        [
            `--source-url=${routeCase.inputs.hostUrl}`,
            `--expected-content-type=${routeCase.expectedContentType}`,
            ...(routeCase.expectedExternalId
                ? [`--expected-external-id=${routeCase.expectedExternalId}`]
                : []),
            ...(routeCase.expectedXSaveType
                ? [`--expected-x-save-type=${routeCase.expectedXSaveType}`]
                : []),
            `--baseline-artifact=${baselineArtifactPath}`,
        ],
        artifactPath,
    )
}

function captureScreenshotNoteStorageBaseline(routeCase, artifactPath) {
    const report = runScreenshotNoteStorageVerification(
        [`--source-url=${routeCase.inputs.hostUrl}`, '--capture-baseline'],
        artifactPath,
    )
    if (report.passed !== true) {
        throw new Error(
            report.error ??
                'Could not capture the pre-action screenshot-note storage state',
        )
    }
}

function verifyScreenshotNoteStorage(
    routeCase,
    baselineArtifactPath,
    artifactPath,
) {
    return runScreenshotNoteStorageVerification(
        [
            `--source-url=${routeCase.inputs.hostUrl}`,
            `--baseline-artifact=${baselineArtifactPath}`,
        ],
        artifactPath,
    )
}

function runScreenshotNoteStorageVerification(arguments_, artifactPath) {
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    let launchError = null
    try {
        execFileSync(
            process.execPath,
            [
                '--import',
                'tsx',
                path.join(
                    SCRIPT_DIR,
                    'verify-youtube-screenshot-note-storage.ts',
                ),
                ...arguments_,
                `--artifact=${artifactPath}`,
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: process.env,
                stdio: ['ignore', 'ignore', 'pipe'],
            },
        )
    } catch (error) {
        launchError = commandErrorMessage(error)
    }
    return readVerificationReport(artifactPath, launchError)
}

function runStorageVerification(arguments_, artifactPath) {
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    let launchError = null
    try {
        execFileSync(
            process.execPath,
            [
                '--import',
                'tsx',
                path.join(SCRIPT_DIR, 'verify-dashboard-content-storage.ts'),
                ...arguments_,
                `--artifact=${artifactPath}`,
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: process.env,
                stdio: ['ignore', 'ignore', 'pipe'],
            },
        )
    } catch (error) {
        // The verifier writes its structured failure report before exiting.
        launchError = commandErrorMessage(error)
    }
    return readVerificationReport(artifactPath, launchError)
}

function resetContentEntity(reset, artifactPath) {
    try {
        execFileSync(
            path.join(WORKSPACE_ROOT, 'node_modules/.bin/tsx'),
            [
                path.join(SCRIPT_DIR, 'reset-content-entity.ts'),
                `--content-type=${reset.type}`,
                ...(typeof reset.externalId === 'string'
                    ? [`--external-id=${reset.externalId}`]
                    : [`--source-url=${reset.sourceUrl}`]),
                `--artifact=${artifactPath}`,
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: process.env,
                stdio: ['ignore', 'ignore', 'inherit'],
            },
        )
    } catch {
        // The reset helper writes its structured failure report before exiting.
    }
    return readVerificationReport(artifactPath)
}

function verifySocialMediaEnrichment(
    contentEntityId,
    artifactPath,
    mediaExpectation,
) {
    try {
        execFileSync(
            path.join(WORKSPACE_ROOT, 'node_modules/.bin/tsx'),
            [
                path.join(SCRIPT_DIR, 'verify-social-media-enrichment.ts'),
                `--content-entity-id=${contentEntityId}`,
                `--artifact=${artifactPath}`,
                ...(typeof mediaExpectation === 'string'
                    ? [`--media-expectation=${mediaExpectation}`]
                    : []),
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: process.env,
                stdio: ['ignore', 'ignore', 'inherit'],
            },
        )
    } catch {
        // The verifier writes its structured failure report before exiting.
    }
    return readVerificationReport(artifactPath)
}

function verifyAgentChatWorkflow(
    contentEntityId,
    mediaExpectation,
    notBefore,
    artifactPath,
    minimumExecutions,
) {
    try {
        execFileSync(
            path.join(WORKSPACE_ROOT, 'node_modules/.bin/tsx'),
            [
                path.join(
                    SCRIPT_DIR,
                    'verify-extension-agent-chat-workflow.ts',
                ),
                `--content-entity-id=${contentEntityId}`,
                ...(typeof mediaExpectation === 'string'
                    ? [`--media-expectation=${mediaExpectation}`]
                    : []),
                `--not-before=${notBefore}`,
                ...(minimumExecutions == null
                    ? []
                    : [`--min-executions=${minimumExecutions}`]),
                `--artifact=${artifactPath}`,
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: process.env,
                stdio: ['ignore', 'ignore', 'inherit'],
            },
        )
    } catch {
        // The verifier writes its structured failure report before exiting.
    }
    return readVerificationReport(artifactPath)
}

function isTagPagesCase(routeCase) {
    return (routeCase.route_file ?? routeCase.routeFile).endsWith(
        'tag-pages.extension.json',
    )
}

function verifyTagStorage(routeCase, artifactPath, timeoutMs) {
    try {
        execFileSync(
            path.join(WORKSPACE_ROOT, 'node_modules/.bin/tsx'),
            [
                path.join(SCRIPT_DIR, 'verify-extension-tag-storage.ts'),
                `--tag-name=${routeCase.inputs.tagName}`,
                `--source-url=${routeCase.inputs.hostUrlA}`,
                `--source-url=${routeCase.inputs.hostUrlB}`,
                `--artifact=${artifactPath}`,
            ],
            {
                cwd: WORKSPACE_ROOT,
                env: {
                    ...process.env,
                    ...(timeoutMs == null
                        ? {}
                        : {
                              UI_E2E_EXTENSION_TAG_VERIFY_TIMEOUT_MS:
                                  String(timeoutMs),
                          }),
                },
                stdio: ['ignore', 'ignore', 'inherit'],
            },
        )
    } catch {
        // The verifier writes its structured failure report before exiting.
    }
    return readVerificationReport(artifactPath)
}

function readVerificationReport(artifactPath, launchError = null) {
    if (!fs.existsSync(artifactPath)) {
        return {
            passed: false,
            error: launchError
                ? `Storage verifier exited before writing its artifact: ${launchError}`
                : `Storage verifier did not write ${artifactPath}`,
        }
    }
    return JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
}

function commandErrorMessage(error) {
    if (!(error instanceof Error)) return String(error)
    const stderr =
        'stderr' in error && Buffer.isBuffer(error.stderr)
            ? error.stderr.toString('utf8').trim()
            : ''
    return (stderr || error.message).slice(-1_000)
}

function loadRouteDefinition(routeFile) {
    return JSON.parse(fs.readFileSync(routeFile, 'utf8'))
}

function storageVerificationsForCase(routeCase) {
    const available = new Set()
    if (routeCase.expectedContentType) available.add('content_entity')
    if (routeCase.requiresAgentChatWorkflow) available.add('agent_chat')
    if (routeCase.requiresScreenshotNoteStorage)
        available.add('screenshot_note')
    if (isTagPagesCase(routeCase)) available.add('content_tag')
    return available
}

function assertContentEntityResetDefinition(routeCase) {
    if (!routeCase.contentEntityReset) return
    const reset = routeCase.contentEntityReset
    if (
        typeof reset.type !== 'string' ||
        reset.type.length === 0 ||
        ((typeof reset.externalId !== 'string' ||
            reset.externalId.length === 0) &&
            (typeof reset.sourceUrl !== 'string' ||
                reset.sourceUrl.length === 0))
    ) {
        throw new Error(
            `${routeCase.id} has an invalid contentEntityReset definition`,
        )
    }
    if (
        routeCase.expectedContentType &&
        routeCase.expectedContentType !== reset.type
    ) {
        throw new Error(
            `${routeCase.id} resets ${reset.type} but expects ${routeCase.expectedContentType}`,
        )
    }
    if (
        routeCase.expectedExternalId &&
        typeof reset.externalId === 'string' &&
        routeCase.expectedExternalId !== reset.externalId
    ) {
        throw new Error(
            `${routeCase.id} resets ${reset.externalId} but expects ${routeCase.expectedExternalId}`,
        )
    }
}

function extensionBrowserArguments() {
    return [
        '--enable-extensions',
        '--enable-unsafe-extension-debugging',
        '--remote-debugging-address=127.0.0.1',
        '--disk-cache-size=1',
        `--user-agent=${BROWSER_USER_AGENT}`,
        `--disable-extensions-except=${EXTENSION_BUILD_PATH}`,
        `--load-extension=${EXTENSION_BUILD_PATH}`,
    ]
}

function extensionIdFromManifest(extensionBuildPath) {
    const manifest = JSON.parse(
        fs.readFileSync(path.join(extensionBuildPath, 'manifest.json'), 'utf8'),
    )
    if (typeof manifest.key !== 'string' || manifest.key.length === 0) {
        throw new Error(
            'Extension manifest key is required for UI E2E diagnostics',
        )
    }
    const digest = createHash('sha256')
        .update(Buffer.from(manifest.key, 'base64'))
        .digest()
        .subarray(0, 16)
    return Array.from(digest, (byte) =>
        [byte >> 4, byte & 0x0f]
            .map((nibble) => String.fromCharCode('a'.charCodeAt(0) + nibble))
            .join(''),
    ).join('')
}

function loadCatalogCases() {
    return CASE_CATALOG_PATHS.flatMap((catalogPath) => {
        const absoluteCatalogPath = path.join(WORKSPACE_ROOT, catalogPath)
        const catalog = JSON.parse(fs.readFileSync(absoluteCatalogPath, 'utf8'))
        const routeFile = path.resolve(WORKSPACE_ROOT, catalog.route)
        if (Array.isArray(catalog.cases) && catalog.cases.length > 0) {
            return catalog.cases.map((routeCase) => ({
                id: routeCase.id,
                inputs: routeCase.inputs ?? {},
                routeFile,
                expectedContentType:
                    routeCase.expectedContentType ??
                    catalog.expectedContentType,
                expectedExternalId:
                    routeCase.expectedExternalId ?? catalog.expectedExternalId,
                expectedXSaveType:
                    routeCase.expectedXSaveType ?? catalog.expectedXSaveType,
                contentEntityReset:
                    routeCase.contentEntityReset ?? catalog.contentEntityReset,
                resetFromSourceUrl:
                    routeCase.resetFromSourceUrl ??
                    catalog.resetFromSourceUrl === true,
                requiresMediaEnrichment:
                    routeCase.requiresMediaEnrichment ??
                    catalog.requiresMediaEnrichment === true,
                requiresAgentChatWorkflow:
                    routeCase.requiresAgentChatWorkflow ??
                    catalog.requiresAgentChatWorkflow === true,
                agentChatExecutionCount:
                    routeCase.agentChatExecutionCount ??
                    catalog.agentChatExecutionCount,
                requiresScreenshotNoteStorage:
                    routeCase.requiresScreenshotNoteStorage ??
                    catalog.requiresScreenshotNoteStorage === true,
                mediaExpectation:
                    routeCase.mediaExpectation ?? catalog.mediaExpectation,
            }))
        }
        if (typeof catalog.sourceCases === 'string') {
            const sourceCatalogPath = path.resolve(
                path.dirname(absoluteCatalogPath),
                catalog.sourceCases,
            )
            const resolvedSourceCatalogPath = fs.existsSync(sourceCatalogPath)
                ? sourceCatalogPath
                : path.resolve(WORKSPACE_ROOT, catalog.sourceCases)
            const sourceCatalog = JSON.parse(
                fs.readFileSync(resolvedSourceCatalogPath, 'utf8'),
            )
            if (
                !Array.isArray(sourceCatalog.cases) ||
                sourceCatalog.cases.length === 0
            ) {
                throw new Error(
                    `Derived extension source catalog is empty: ${catalog.sourceCases}`,
                )
            }
            const aliases = catalog.inputAliases ?? {}
            const caseIdPrefix = catalog.caseIdPrefix ?? ''
            return sourceCatalog.cases.map((sourceCase) => {
                const aliasedInputs = Object.fromEntries(
                    Object.entries(aliases).map(([target, source]) => {
                        const value = sourceCase.inputs?.[source]
                        if (typeof value !== 'string') {
                            throw new Error(
                                `Derived extension case ${sourceCase.id} is missing ${source}`,
                            )
                        }
                        return [target, value]
                    }),
                )
                return {
                    id: `${caseIdPrefix}${sourceCase.id}`,
                    inputs: {
                        ...(catalog.defaultInputs ?? {}),
                        ...(sourceCase.inputs ?? {}),
                        ...aliasedInputs,
                    },
                    routeFile,
                    expectedContentType:
                        sourceCase.expectedContentType ??
                        catalog.expectedContentType,
                    expectedExternalId:
                        sourceCase.expectedExternalId ??
                        catalog.expectedExternalId,
                    contentEntityReset:
                        sourceCase.contentEntityReset ??
                        catalog.contentEntityReset,
                    resetFromSourceUrl:
                        sourceCase.resetFromSourceUrl ??
                        catalog.resetFromSourceUrl === true,
                    requiresMediaEnrichment:
                        sourceCase.requiresMediaEnrichment ??
                        catalog.requiresMediaEnrichment === true,
                    requiresAgentChatWorkflow:
                        sourceCase.requiresAgentChatWorkflow ??
                        catalog.requiresAgentChatWorkflow === true,
                    mediaExpectation:
                        sourceCase.mediaExpectation ?? catalog.mediaExpectation,
                }
            })
        }
        {
            throw new Error(`Extension case catalog is empty: ${catalogPath}`)
        }
    })
}

function assertExtensionBuild() {
    for (const fileName of [
        'manifest.json',
        'background.js',
        'content-script.js',
    ]) {
        const filePath = path.join(EXTENSION_BUILD_PATH, fileName)
        if (!fs.existsSync(filePath)) {
            throw new Error(
                `Extension suite requires the built MV3 artifact at ${filePath}`,
            )
        }
    }
}

function assertAuthenticatedProfilePrerequisite() {
    const requiredProfileFiles = [
        path.join(HOST_PROFILE_DIR, 'Local State'),
        path.join(HOST_PROFILE_DIR, 'Default', 'Preferences'),
    ]
    const missingFiles = requiredProfileFiles.filter(
        (filePath) => !fs.existsSync(filePath),
    )
    if (missingFiles.length > 0) {
        throw new Error(
            `Extension UI suites require the persistent OpenHands browser profile produced by the web authentication suite; missing ${missingFiles.join(', ')}`,
        )
    }
}

function isExtensionInstalledInProfile() {
    const manifest = JSON.parse(
        fs.readFileSync(
            path.join(EXTENSION_BUILD_PATH, 'manifest.json'),
            'utf8',
        ),
    )
    const extensionId =
        process.env.UI_E2E_EXTENSION_ID ??
        extensionIdFromManifestKey(manifest.key)
    for (const fileName of ['Preferences', 'Secure Preferences']) {
        const preferencesPath = path.join(HOST_PROFILE_DIR, 'Default', fileName)
        try {
            const preferences = JSON.parse(
                fs.readFileSync(preferencesPath, 'utf8'),
            )
            if (preferences.extensions?.settings?.[extensionId] != null) {
                return true
            }
        } catch {
            // Chromium may not have created this preference file yet.
        }
    }
    return false
}

function extensionIdFromManifestKey(key) {
    if (typeof key !== 'string' || !key) {
        throw new Error(
            'Extension suite requires a manifest key or UI_E2E_EXTENSION_ID',
        )
    }
    const alphabet = 'abcdefghijklmnop'
    return [...createHash('sha256').update(Buffer.from(key, 'base64')).digest()]
        .slice(0, 16)
        .flatMap((byte) => [alphabet[byte >> 4], alphabet[byte & 15]])
        .join('')
}

async function requireHealthyEndpoint(url, label) {
    let response
    try {
        response = await fetch(url, { redirect: 'manual' })
    } catch (error) {
        throw new Error(`${label} is unavailable at ${url}: ${message(error)}`)
    }
    if (response.status < 200 || response.status >= 400) {
        throw new Error(`${label} returned HTTP ${response.status} at ${url}`)
    }
}

function message(error) {
    return error instanceof Error ? error.message : String(error)
}
