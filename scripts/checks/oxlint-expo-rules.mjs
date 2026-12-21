import { existsSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'
import { typeServices } from './oxlint-type-services.mjs'

// Expo and import rules for the mobile app that oxlint does not have itself.

const isProcessEnv = (node) =>
    node?.type === 'MemberExpression' &&
    node.object.name === 'process' &&
    node.property.name === 'env'

// Metro replaces `process.env.NAME` at build time, so the name must be
// written out.
export const noEnvVarDestructuring = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        'VariableDeclarator[id.type="ObjectPattern"]'(node) {
            if (!isProcessEnv(node.init)) return
            for (const { value } of node.id.properties) {
                context.report({
                    node,
                    message: `Unexpected destructuring. Cannot destructure ${value?.name ?? 'variables'} from process.env`,
                })
            }
        },
    }),
}

export const noDynamicEnvVar = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        VariableDeclarator(node) {
            const { init } = node
            if (
                init?.type === 'MemberExpression' &&
                init.computed &&
                isProcessEnv(init.object)
            ) {
                context.report({
                    node,
                    message: `Unexpected dynamic access. Cannot dynamically access ${context.sourceCode.getText(init.property)} from process.env`,
                })
            }
        },
    }),
}

const typeDeclarations = new Set([
    'TSInterfaceDeclaration',
    'TSTypeAliasDeclaration',
    'TSModuleDeclaration',
])
const domFunctions = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])

export const useDomExports = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        Program(program) {
            const directive = program.body.findIndex(
                (statement) => statement.expression?.value === 'use dom',
            )
            if (directive === -1) return
            const report = (node, message) => context.report({ node, message })
            const other =
                'Files with the "use dom" directive may not contain named exports or other default exports.'
            let hasDefault = false
            for (const node of program.body.slice(directive + 1)) {
                if (node.type === 'ExportNamedDeclaration') {
                    if (typeDeclarations.has(node.declaration?.type)) continue
                    const isDefault = node.specifiers.some(
                        (specifier) => specifier.exported.name === 'default',
                    )
                    if (!isDefault || hasDefault || node.specifiers.length > 1)
                        report(node, other)
                    hasDefault ||= isDefault
                } else if (node.type === 'ExportDefaultDeclaration') {
                    const { declaration } = node
                    if (hasDefault) report(node, other)
                    else if (declaration.type === 'Identifier') {
                        // The name of a function elsewhere in the file.
                    } else if (!domFunctions.has(declaration.type))
                        report(node, 'The default export must be a function.')
                    else if (declaration.async)
                        report(
                            node,
                            'The default export must not be an async function.',
                        )
                    hasDefault = true
                } else if (
                    node.type === 'ExportAllDeclaration' &&
                    node.exported?.name === 'default'
                ) {
                    if (hasDefault) report(node, other)
                    hasDefault = true
                }
            }
            if (!hasDefault) {
                report(
                    program,
                    'Files with the "use dom" directive must export a React component as the default export.',
                )
            }
        },
    }),
}

const optionsByFolder = new Map()
function compilerOptions(folder) {
    if (!optionsByFolder.has(folder)) {
        const config = ts.findConfigFile(folder, ts.sys.fileExists)
        optionsByFolder.set(
            folder,
            ts.getParsedCommandLineOfConfigFile(
                config,
                {},
                { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
            ).options,
        )
    }
    return optionsByFolder.get(folder)
}

function resolves(source, filename) {
    if (isBuiltin(source)) return true
    const options = compilerOptions(dirname(filename))
    if (ts.resolveModuleName(source, filename, options, ts.sys).resolvedModule)
        return true
    // An asset, such as an image or a style sheet, is a file for Metro only.
    if (source.startsWith('.')) {
        return existsSync(resolve(dirname(filename), source))
    }
    const alias = Object.entries(options.paths ?? {}).find(
        ([pattern]) =>
            pattern.endsWith('*') && source.startsWith(pattern.slice(0, -1)),
    )
    if (alias) {
        const [pattern, targets] = alias
        const rest = source.slice(pattern.length - 1)
        return targets.some((target) =>
            existsSync(
                resolve(options.pathsBasePath, target.replace('*', rest)),
            ),
        )
    }
    try {
        createRequire(filename).resolve(source)
        return true
    } catch {
        return false
    }
}

// The type check of the app leaves out JavaScript and the test services.
export const noUnresolved = {
    meta: { type: 'problem', schema: [] },
    create(context) {
        const check = ({ source }) => {
            if (!source || resolves(source.value, context.filename)) return
            context.report({
                node: source,
                message: `Unable to resolve path to module '${source.value}'.`,
            })
        }
        return {
            ImportDeclaration: check,
            ExportNamedDeclaration: check,
            ExportAllDeclaration: check,
        }
    },
}

/**
 * The names that a module exports, without its default. A name that is only a
 * type starts with `type `.
 */
function exportedNames(context, source) {
    const { checker, tsNode } = typeServices(context)
    const module = checker.getSymbolAtLocation(tsNode(source))
    if (!module) return undefined
    const name = (symbol) => {
        const target =
            symbol.flags & ts.SymbolFlags.Alias
                ? checker.getAliasedSymbol(symbol)
                : symbol
        return target.flags & ts.SymbolFlags.Value
            ? symbol.name
            : `type ${symbol.name}`
    }
    return new Set(
        checker
            .getExportsOfModule(module)
            .filter((symbol) => symbol.name !== 'default')
            .map(name),
    )
}

/** The names that a file exports itself, written as `exportedNames` does. */
const ownExportNames = (program, context) =>
    program.body
        .filter((node) => node.type === 'ExportNamedDeclaration')
        .flatMap(({ declaration, specifiers }) => {
            if (!declaration) {
                return specifiers.map(
                    ({ exported }) => exported.name ?? exported.value,
                )
            }
            return typeDeclarations.has(declaration.type)
                ? [`type ${declaration.id.name}`]
                : context.sourceCode
                      .getDeclaredVariables(declaration)
                      .map(({ name }) => name)
        })

// oxlint's `import/export` compares only the names written in the file. Two
// `export *` with the same name export neither, and no type error says so.
export const noExportAllConflict = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        Program(program) {
            const all = program.body.filter(
                (node) =>
                    node.type === 'ExportAllDeclaration' && !node.exported,
            )
            if (all.length === 0) return
            const seen = new Set(ownExportNames(program, context))
            for (const node of all) {
                const names = exportedNames(context, node.source)
                if (names?.size === 0) {
                    context.report({
                        node: node.source,
                        message: `No named exports found in module '${node.source.value}'.`,
                    })
                }
                for (const name of names ?? []) {
                    if (seen.has(name)) {
                        context.report({
                            node,
                            message: `Multiple exports of name '${name.replace('type ', '')}'.`,
                        })
                    }
                    seen.add(name)
                }
            }
        },
    }),
}

// oxlint's own rule does not read CommonJS packages such as React.
export const noDefaultMemberImport = {
    meta: { type: 'suggestion', schema: [] },
    create: (context) => ({
        ImportDeclaration(node) {
            const name = node.specifiers.find(
                (specifier) => specifier.type === 'ImportDefaultSpecifier',
            )
            if (!name) return
            const [variable] = context.sourceCode.getDeclaredVariables(name)
            // `name.member`, and `const { member } = name`.
            const members = variable.references.flatMap(({ identifier }) => {
                const { parent } = identifier
                if (
                    parent.type === 'MemberExpression' &&
                    !parent.computed &&
                    parent.object === identifier
                )
                    return [{ node: parent, property: parent.property.name }]
                if (
                    parent.type === 'VariableDeclarator' &&
                    parent.init === identifier &&
                    parent.id.type === 'ObjectPattern'
                )
                    return parent.id.properties.map(({ key }) => ({
                        node: parent.id,
                        property: key?.name,
                    }))
                return []
            })
            if (members.length === 0) return
            const exported = exportedNames(context, node.source)
            if (!exported) return
            for (const { node: member, property } of members) {
                if (exported.has(property)) {
                    context.report({
                        node: member,
                        message: `"${variable.name}" also has a named export "${property}". Check if you meant to import { ${property} } from "${node.source.value}".`,
                    })
                }
            }
        },
    }),
}
