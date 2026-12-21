import {
    noDefaultMemberImport,
    noDynamicEnvVar,
    noEnvVarDestructuring,
    noExportAllConflict,
    noUnresolved,
    useDomExports,
} from './oxlint-expo-rules.mjs'
import {
    noDeprecated,
    noFindDomNode,
    noTargetBlank,
} from './oxlint-react-rules.mjs'
import { returnAwait } from './oxlint-return-await.mjs'

// General code rules that oxlint does not have itself.

const isMethodValue = (node) =>
    /^(?:ArrowFunctionExpression|FunctionExpression|TSEmptyBodyFunctionExpression)$/.test(
        node?.type,
    )

// Methods, and properties that hold a function, are camelCase and may start
// with one underscore. Classes and types are PascalCase.
const namingConvention = {
    meta: { type: 'suggestion', schema: [] },
    create(context) {
        const report = (node, name, format) =>
            context.report({
                node,
                message: `\`${name}\` must match the ${format} format.`,
            })
        const checkMethod = ({ key, computed }) => {
            if (computed) return
            const name = String(key.name ?? key.value)
            const bare = name.startsWith('_') ? name.slice(1) : name
            if (bare.includes('_') || /^\p{Lu}/u.test(bare)) {
                report(key, name, 'camelCase')
            }
        }
        const checkProperty = (node) => {
            if (isMethodValue(node.value)) checkMethod(node)
        }
        const checkClassMethod = (node) => {
            if (node.kind === 'method') checkMethod(node)
        }
        const checkType = ({ id }) => {
            if (id && (id.name.includes('_') || /^\p{Ll}/u.test(id.name))) {
                report(id, id.name, 'PascalCase')
            }
        }
        return {
            MethodDefinition: checkClassMethod,
            TSAbstractMethodDefinition: checkClassMethod,
            PropertyDefinition: checkProperty,
            Property(node) {
                if (node.kind === 'init') checkProperty(node)
            },
            TSMethodSignature: checkMethod,
            TSPropertySignature(node) {
                if (
                    node.typeAnnotation?.typeAnnotation.type ===
                    'TSFunctionType'
                )
                    checkMethod(node)
            },
            ClassDeclaration: checkType,
            ClassExpression: checkType,
            TSInterfaceDeclaration: checkType,
            TSTypeAliasDeclaration: checkType,
            TSEnumDeclaration: checkType,
            TSTypeParameter: ({ name }) => checkType({ id: name }),
        }
    },
}

// A module is always strict, so only a script can break these two.
const noOctal = {
    meta: { type: 'problem', schema: [] },
    create: (context) => ({
        'Literal[raw=/^0\\d/]': (node) =>
            context.report({
                node,
                message: 'Octal literals should not be used.',
            }),
    }),
}
const noDupeArgs = {
    meta: { type: 'problem', schema: [] },
    create(context) {
        const check = ({ params }) => {
            const seen = new Set()
            for (const param of params) {
                if (param.name && seen.has(param.name)) {
                    context.report({
                        node: param,
                        message: `Duplicate param '${param.name}'.`,
                    })
                }
                seen.add(param.name)
            }
        }
        return { FunctionDeclaration: check, FunctionExpression: check }
    },
}

export default {
    meta: { name: 'memex' },
    rules: {
        'return-await': returnAwait,
        'naming-convention': namingConvention,
        'no-octal': noOctal,
        'no-dupe-args': noDupeArgs,
        'no-deprecated-react': noDeprecated,
        'no-find-dom-node': noFindDomNode,
        'no-target-blank': noTargetBlank,
        'use-dom-exports': useDomExports,
        'no-env-var-destructuring': noEnvVarDestructuring,
        'no-export-all-conflict': noExportAllConflict,
        'no-dynamic-env-var': noDynamicEnvVar,
        'no-named-as-default-member': noDefaultMemberImport,
        'no-unresolved': noUnresolved,
    },
}
