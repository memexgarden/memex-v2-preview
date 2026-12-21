import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Syntax that Memex UI code must not use. Each restriction is one selector
// with its own rule id, so `.oxlintrc.json` turns it off for exactly the files
// that may use it.
const themeColorLiteral =
    'Use theme.roles or an existing specialized theme token instead of a hex/rgb color literal.'

function restrict(message, ...selectors) {
    return {
        meta: { type: 'problem', schema: [] },
        create: (context) =>
            Object.fromEntries(
                selectors.map((selector) => [
                    selector,
                    (node) => context.report({ node, message }),
                ]),
            ),
    }
}

// The files that still open the raw part, with the reason. Only the person adds
// one: move a file to the responsive dialog and delete its entry.
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const RAW_DIALOG_FILE = 'scripts/checks/raw-dialog-exceptions.json'
const rawDialogExceptions = new Set(
    Object.keys(JSON.parse(readFileSync(path.join(ROOT, RAW_DIALOG_FILE)))),
)
for (const file of rawDialogExceptions) {
    if (!existsSync(path.join(ROOT, file))) {
        throw new Error(
            `${RAW_DIALOG_FILE}: ${file} does not exist. Delete its entry.`,
        )
    }
}
const RAW_DIALOG_SOURCE = /core\/ui\/coss\/dialog(\.[jt]sx?)?$/
const RAW_DRAWER_SOURCE = /core\/ui\/coss\/drawer(\.[jt]sx?)?$/
// The menu parts of the drawer have no responsive version of their own.
const RAW_DRAWER_NAMES = new Set(['Drawer', 'DrawerPopup'])

const nameOf = (node) => node?.name ?? node?.value
// The shared parts that wrap the raw dialog, and their gallery.
const RAW_DIALOG_OWNERS =
    /^client\/src\/features\/(core\/ui|component-library|mobile-bottom-sheet)\//
const RAW_POPUP =
    'JSXMemberExpression[object.name=/^(DialogPrimitive|AlertDialogPrimitive|SheetPrimitive)$/][property.name="Popup"]'

// One rule id for the raw popup and the raw dialog import: `.oxlintrc.json`
// may not grow, so the import check rides on the override that enables this id.
const noRawDialog = {
    meta: { type: 'problem', schema: [] },
    create(context) {
        const popup = {
            [RAW_POPUP]: (node) =>
                context.report({
                    node,
                    message:
                        'Use OverlayDialog from @/features/core/ui/components/overlay-dialog (or a coss Dialog/Sheet part), not a hand-built Base UI popup.',
                }),
        }
        const file = path
            .relative(ROOT, context.filename)
            .split(path.sep)
            .join('/')
        if (RAW_DIALOG_OWNERS.test(file)) return popup
        const isException = rawDialogExceptions.has(file)
        let hasRawImport = false
        const report = (node) => {
            hasRawImport = true
            if (isException) return
            context.report({
                node,
                message: `Use Dialog from @/features/core/ui/components/responsive-dialog: on phones it is our bottom sheet, and this part is not. Do not add the file to ${RAW_DIALOG_FILE}.`,
            })
        }
        const checkSource = (node, names) => {
            const source = node.source?.value
            if (typeof source !== 'string') return
            if (
                RAW_DIALOG_SOURCE.test(source) ||
                (RAW_DRAWER_SOURCE.test(source) &&
                    names.some(
                        (name) =>
                            name === undefined || RAW_DRAWER_NAMES.has(name),
                    ))
            ) {
                report(node)
            }
        }
        return {
            ...popup,
            // A namespace import or an `export *` has no name, so it counts as all.
            ImportDeclaration: (node) =>
                checkSource(
                    node,
                    node.specifiers.map(({ imported }) => nameOf(imported)),
                ),
            ExportNamedDeclaration: (node) =>
                checkSource(
                    node,
                    node.specifiers.map(({ local }) => nameOf(local)),
                ),
            ExportAllDeclaration: (node) => checkSource(node, [undefined]),
            ImportExpression: (node) => checkSource(node, [undefined]),
            'Program:exit': (node) => {
                if (isException && !hasRawImport) {
                    context.report({
                        node,
                        message: `This file no longer imports the raw dialog: delete its entry from ${RAW_DIALOG_FILE}.`,
                    })
                }
            },
        }
    },
}

export default {
    meta: { name: 'memex-ui' },
    rules: {
        'no-browser-dialog': restrict(
            'Use a logic-owned ConfirmationDialog for confirmation, or shared Alert/Toast for feedback.',
            'CallExpression[callee.object.name="window"]:matches([callee.property.name=/^(confirm|alert)$/], [callee.property.value=/^(confirm|alert)$/])',
        ),
        'no-raw-dialog-popup': noRawDialog,
        'no-floating-dom': restrict(
            '@floating-ui/dom is only allowed in the shared overlay/selection-position.ts adapter.',
            'ImportDeclaration[source.value="@floating-ui/dom"]',
        ),
        'no-native-control': restrict(
            'Style a shared control instead of creating a native interactive control.',
            'MemberExpression[object.name="styled"][property.name=/^(button|textarea|select)$/]',
        ),
        'no-native-input': restrict(
            'Use shared TextField, Checkbox, Radio or Select.',
            'MemberExpression[object.name="styled"][property.name="input"]',
        ),
        'no-color-literal': restrict(
            themeColorLiteral,
            'Literal[value=/#[a-f0-9]{3,8}\\b|rgba?\\(\\s*[0-9]/i]',
            'TemplateElement[value.raw=/#[a-f0-9]{3,8}\\b|rgba?\\(\\s*[0-9]/i]',
        ),
        // Interface icons come by name from the central icon module, so each
        // build bundles only the icons that it imports.
        'no-lucide-import': restrict(
            'Import interface icons by name from @/features/icons.',
            ':matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/^lucide-react(\\/|$)/]',
        ),
        'no-icon-namespace': restrict(
            'Import icons by name: a namespace import bundles every icon.',
            'ImportDeclaration[source.value=/^@\\/features\\/icons(\\/|$)/] > ImportNamespaceSpecifier',
            'ExportAllDeclaration[source.value=/^@\\/features\\/icons(\\/|$)/]',
        ),
    },
}
