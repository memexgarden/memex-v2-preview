import path from 'node:path'

export type AgentRole =
    | 'author'
    | 'tester'
    | 'classifier'
    | 'fixer'
    | 'validator'
export type ToolAction =
    | 'scenario.read'
    | 'scenario.propose'
    | 'surface.inspect'
    | 'surface.act'
    | 'oracle.run'
    | 'artifact.write'
    | 'repository.read'
    | 'repository.write'
    | 'approval.record'
    | 'scm.credentials'
    | 'scm.publish_draft_pr'

const roleActions: Readonly<Record<AgentRole, readonly ToolAction[]>> = {
    author: [
        'scenario.read',
        'scenario.propose',
        'surface.inspect',
        'artifact.write',
    ],
    tester: [
        'scenario.read',
        'surface.inspect',
        'surface.act',
        'oracle.run',
        'artifact.write',
    ],
    classifier: ['scenario.read', 'artifact.write', 'repository.read'],
    fixer: [
        'scenario.read',
        'artifact.write',
        'repository.read',
        'repository.write',
    ],
    validator: [
        'scenario.read',
        'surface.inspect',
        'surface.act',
        'oracle.run',
        'artifact.write',
        'repository.read',
    ],
}

export const DEFAULT_PROTECTED_PATHS = [
    'testing/test-flows',
    'testing/e2e/SCENARIO_MANIFEST.json',
    'testing/e2e/SCENARIO_STATUS.md',
    'testing/e2e/catalog',
    'testing/e2e/contracts',
    'testing/e2e/scenarios',
    'testing/e2e/execution-plans',
    'testing/e2e/bindings',
    'testing/e2e/fixtures',
    'testing/e2e/policies',
    'testing/e2e/src/catalog',
    'testing/e2e/src/contracts',
    'testing/e2e/src/policy',
    'testing/e2e/src/runtime/role-instructions.ts',
    'docs/for-agents-internal',
    '.agents',
    '.codex',
    '.github/copilot-instructions.md',
] as const

export interface ToolAuthorizationRequest {
    role: AgentRole
    action: ToolAction
    path?: string
    approvedActions?: readonly ToolAction[]
}

export function authorizeTool(request: ToolAuthorizationRequest): void {
    const permitted = new Set([
        ...roleActions[request.role],
        ...(request.approvedActions ?? []),
    ])
    if (!permitted.has(request.action)) {
        throw new Error(
            `${request.role} is not authorized for ${request.action}`,
        )
    }
    if (request.action === 'repository.write' && request.path) {
        assertUnprotectedPath(request.path)
    }
    if (
        request.action === 'scm.publish_draft_pr' ||
        request.action === 'scm.credentials'
    ) {
        throw new Error(
            'SCM credentials and publication are publisher-only and cannot be worker-authorized',
        )
    }
}

export function authorizeControllerPublication(input: {
    approved: boolean
    sourceDirty: boolean
}): void {
    if (!input.approved) {
        throw new Error('SCM publication requires controller approval')
    }
    if (input.sourceDirty) {
        throw new Error('Dirty-source runs cannot publish SCM changes')
    }
}

export function assertUnprotectedPath(candidatePath: string): void {
    const normalized = path.posix.normalize(candidatePath.replaceAll('\\', '/'))
    if (
        normalized === '..' ||
        normalized.startsWith('../') ||
        path.isAbsolute(candidatePath)
    ) {
        throw new Error(`Unsafe repository path: ${candidatePath}`)
    }
    if (
        normalized === 'AGENTS.md' ||
        normalized.endsWith('/AGENTS.md') ||
        normalized === 'CLAUDE.md' ||
        normalized.endsWith('/CLAUDE.md') ||
        normalized === 'SKILL.md' ||
        normalized.endsWith('/SKILL.md') ||
        normalized === 'migrations' ||
        normalized.startsWith('migrations/') ||
        normalized.includes('/migrations/') ||
        normalized.endsWith('/migrations') ||
        DEFAULT_PROTECTED_PATHS.some(
            (protectedPath) =>
                normalized === protectedPath ||
                normalized.startsWith(`${protectedPath}/`),
        )
    ) {
        throw new Error(
            `Protected test-contract path cannot be changed: ${candidatePath}`,
        )
    }
}

export function assertFeatureScopedPath(
    candidatePath: string,
    allowedPaths: readonly string[],
): void {
    assertUnprotectedPath(candidatePath)
    const normalized = normalizeRepositoryPath(candidatePath)
    const allowed = allowedPaths.some((allowedPath) => {
        const scope = normalizeRepositoryPath(allowedPath).replace(/\/$/, '')
        return normalized === scope || normalized.startsWith(`${scope}/`)
    })
    if (!allowed) {
        throw new Error(
            `Repair path is outside the feature-scoped allowlist: ${candidatePath}`,
        )
    }
}

function normalizeRepositoryPath(candidatePath: string): string {
    const normalized = path.posix.normalize(candidatePath.replaceAll('\\', '/'))
    if (
        normalized === '..' ||
        normalized.startsWith('../') ||
        path.isAbsolute(candidatePath)
    ) {
        throw new Error(`Unsafe repository path: ${candidatePath}`)
    }
    return normalized
}

export interface TrustedPolicyEnvelope {
    trustedPolicyDigest: string
    grantedCapabilities: readonly string[]
}

export function resolveRequestedCapabilities(
    trusted: TrustedPolicyEnvelope,
    requested: readonly string[],
): string[] {
    const granted = new Set(trusted.grantedCapabilities)
    const widened = requested.find((capability) => !granted.has(capability))
    if (widened) {
        throw new Error(
            `Repository request cannot widen trusted capability: ${widened}`,
        )
    }
    return [...requested]
}
