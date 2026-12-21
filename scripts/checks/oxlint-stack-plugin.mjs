import path from 'node:path'
import { logicSignal } from '../../lint/logic-signal.ts'
import stack from '../../lint/stack-plugin.ts'

// The template's UI rules apply to the client workspace only. Memex keeps
// shared UI in common/src/features as well, so lint those files as if they sat
// at the same path under client/src. The web, extension, in-page runtime,
// Obsidian and mobile touchpoints sit in client/touchpoints, outside
// client/src; map them under client/src so the template rules apply there too.
const root = path.resolve(import.meta.dirname, '../..')
const escapedRoot = root.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
const touchpointPattern = new RegExp(
    `^${escapedRoot}/client/touchpoints/(web|extension|in-page-runtimes|obsidian)/`,
)
const webFeaturePattern = new RegExp(
    `^${escapedRoot}/client/touchpoints/web/(?:website/)?features/`,
)
const sharedRolePattern = new RegExp(
    `^(${escapedRoot}/(?:client|common|server))/src/(services|storage)/`,
)
const serverFeatureFunctionPattern = new RegExp(
    `^(${escapedRoot}/server/src/features/[^/]+)/functions/(?!(?:[^/]+/)*(?:tests|testing|__tests__)/)`,
)
const clientFeatureComponentPattern = new RegExp(
    `^(${escapedRoot}/client/src/features/[^/]+)/((?!ui/|logic/|services/|storage/|tests/|testing/|__tests__/)[^/].*\\.[jt]sx)$`,
)
const touchpointComponentPattern = new RegExp(
    `^${escapedRoot}/client/touchpoints/(web|extension|in-page-runtimes|obsidian)/((?!(?:[^/]+/)*(?:logic|services|storage|scripts|tests|testing|__tests__)/).+\\.[jt]sx)$`,
)

function adaptClientFilename(filename) {
    return filename
        .replace(root + '/common/src/features/', root + '/client/src/features/')
        .replace(touchpointPattern, root + '/client/src/touchpoints/$1/')
        .replace(
            root + '/client/touchpoints/mobile/src/',
            root + '/client/src/',
        )
}

function adaptNoEffectRunnerFilename(filename) {
    return filename
        .replace(root + '/common/src/features/', root + '/client/src/features/')
        .replace(
            root + '/client/touchpoints/mobile/src/',
            root + '/client/src/',
        )
        .replace(
            root + '/client/touchpoints/mobile/app/',
            root + '/client/src/features/mobile-app/ui/',
        )
        .replace(webFeaturePattern, root + '/client/src/features/')
        .replace(sharedRolePattern, '$1/src/features/_shared/$2/')
        .replace(
            root + '/client/src/content-script/services/',
            root + '/client/src/features/_shared/services/',
        )
        .replace(
            root + '/server/src/runtime/background-workers/services/',
            root + '/server/src/features/_shared/services/',
        )
        .replace(
            root + '/client/touchpoints/obsidian/storage/',
            root + '/client/src/features/obsidian/storage/',
        )
        .replace(serverFeatureFunctionPattern, '$1/handlers/')
        .replace(clientFeatureComponentPattern, '$1/ui/$2')
        .replace(
            touchpointComponentPattern,
            root + '/client/src/features/touchpoint-$1/ui/$2',
        )
}

function adaptRule(rule, adaptFilename) {
    return {
        ...rule,
        create(context) {
            const original = context.filename ?? context.getFilename()
            const filename = adaptFilename(original)
            if (filename === original) {
                return rule.create(context)
            }
            const adapted = Object.create(context, {
                filename: { value: filename },
                getFilename: { value: () => filename },
            })
            return rule.create(adapted)
        },
    }
}

export const templateLogicSignal = adaptRule(logicSignal, adaptClientFilename)

export default {
    ...stack,
    rules: Object.fromEntries(
        Object.entries(stack.rules).map(([name, rule]) => [
            name,
            adaptRule(
                rule,
                name === 'no-effect-runner'
                    ? adaptNoEffectRunnerFilename
                    : adaptClientFilename,
            ),
        ]),
    ),
}
