import ts from 'typescript'
import path from 'node:path'

const groups = ['services', 'storage', 'workflows']

function propertyName(node) {
    return node.name &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
        ? node.name.text
        : undefined
}

function isType(node) {
    if (
        ts.isExpressionWithTypeArguments(node) &&
        node.parent?.token === ts.SyntaxKind.ExtendsKeyword &&
        (ts.isClassDeclaration(node.parent.parent) ||
            ts.isClassExpression(node.parent.parent))
    )
        return false
    return (
        ts.isTypeNode(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isImportTypeNode(node)
    )
}

function pruneModule(source, rootNames) {
    const named = new Map()
    for (const statement of source.statements) {
        if (
            ts.isFunctionDeclaration(statement) ||
            ts.isClassDeclaration(statement)
        ) {
            if (statement.name) named.set(statement.name.text, statement)
        } else if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations) {
                if (!ts.isIdentifier(declaration.name))
                    throw new Error(
                        'Catalog modules must use named top-level bindings',
                    )
                named.set(declaration.name.text, declaration)
            }
        }
    }
    const needed = new Set(rootNames)
    for (const name of needed) {
        const declaration = named.get(name)
        if (declaration)
            for (const dependency of identifiers(declaration))
                needed.add(dependency)
    }
    const statements = source.statements.flatMap((statement) => {
        if (isType(statement) || ts.isExportDeclaration(statement)) return []
        if (ts.isImportDeclaration(statement)) {
            const clause = statement.importClause
            if (!clause) return [statement]
            if (clause.isTypeOnly) return []
            const defaultImport =
                clause.name && needed.has(clause.name.text)
                    ? clause.name
                    : undefined
            let bindings = clause.namedBindings
            if (bindings && ts.isNamedImports(bindings)) {
                const elements = bindings.elements.filter(
                    (item) => !item.isTypeOnly && needed.has(item.name.text),
                )
                bindings = elements.length
                    ? ts.factory.updateNamedImports(bindings, elements)
                    : undefined
            } else if (bindings && !needed.has(bindings.name.text))
                bindings = undefined
            if (!defaultImport && !bindings) return []
            return [
                ts.factory.updateImportDeclaration(
                    statement,
                    statement.modifiers,
                    ts.factory.updateImportClause(
                        clause,
                        false,
                        defaultImport,
                        bindings,
                    ),
                    statement.moduleSpecifier,
                    statement.attributes,
                ),
            ]
        }
        if (ts.isVariableStatement(statement)) {
            const declarations = statement.declarationList.declarations.filter(
                (item) => needed.has(item.name.text),
            )
            return declarations.length
                ? [
                      ts.factory.updateVariableStatement(
                          statement,
                          statement.modifiers,
                          ts.factory.updateVariableDeclarationList(
                              statement.declarationList,
                              declarations,
                          ),
                      ),
                  ]
                : []
        }
        if (statement.name && !needed.has(statement.name.text)) return []
        return [statement]
    })
    return ts.factory.updateSourceFile(source, statements)
}

function runtimeChildren(node, visit) {
    if (isType(node)) return
    ts.forEachChild(node, visit)
}

function identifiers(node) {
    const names = new Set()
    function visit(child) {
        if (ts.isIdentifier(child)) names.add(child.text)
        runtimeChildren(child, visit)
    }
    visit(node)
    return names
}

function factoryObject(source, factoryName, catalogName) {
    const factory = source.statements.find(
        (statement) =>
            ts.isFunctionDeclaration(statement) &&
            statement.name?.text === factoryName,
    )
    const returned = factory?.body?.statements.find(
        (statement) =>
            ts.isReturnStatement(statement) &&
            ts.isObjectLiteralExpression(statement.expression),
    )
    const catalog = catalogName
        ? factory?.body?.statements
              .filter(ts.isVariableStatement)
              .flatMap((statement) => statement.declarationList.declarations)
              .find(
                  (declaration) =>
                      ts.isIdentifier(declaration.name) &&
                      declaration.name.text === catalogName,
              )
        : undefined
    const object = catalogName ? catalog?.initializer : returned?.expression
    if (!object || !ts.isObjectLiteralExpression(object)) {
        throw new Error(`Missing object factory ${factoryName}`)
    }
    return { factory, object, binding: catalog }
}

function bindingNames(name) {
    if (ts.isIdentifier(name)) return [name.text]
    return name.elements.flatMap((element) =>
        ts.isBindingElement(element) ? bindingNames(element.name) : [],
    )
}

// Catalog initializers are construction recipes, so an unselected initializer
// must not run. Retain the lexical dependency closure of the selected recipes.
function pruneLocals(statements) {
    const declarations = new Map()
    const roots = []
    for (const statement of statements) {
        if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations) {
                for (const name of bindingNames(declaration.name))
                    declarations.set(name, declaration)
            }
        } else roots.push(statement)
    }
    const needed = new Set(roots.flatMap((root) => [...identifiers(root)]))
    for (const name of needed) {
        const declaration = declarations.get(name)
        if (declaration?.initializer) {
            for (const dependency of identifiers(declaration.initializer))
                needed.add(dependency)
        }
    }
    return statements.flatMap((statement) => {
        if (!ts.isVariableStatement(statement)) return [statement]
        const selected = statement.declarationList.declarations.filter(
            (declaration) =>
                bindingNames(declaration.name).some((name) => needed.has(name)),
        )
        return selected.length
            ? [
                  ts.factory.updateVariableStatement(
                      statement,
                      statement.modifiers,
                      ts.factory.updateVariableDeclarationList(
                          statement.declarationList,
                          selected,
                      ),
                  ),
              ]
            : []
    })
}

export class EdgeDependencyCompiler {
    constructor({ root, functionsRoot, entries }) {
        this.root = root
        this.shared = path.join(functionsRoot, '_shared')
        this.program = ts.createProgram(entries, {
            target: ts.ScriptTarget.ESNext,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            baseUrl: this.shared,
            paths: {
                '@shared/*': ['*'],
                '@app/common/*': ['vendored/common/*'],
                '~/*': ['vendored/server-src/*'],
            },
            allowImportingTsExtensions: true,
            allowJs: true,
            resolveJsonModule: true,
            skipLibCheck: true,
            noEmit: true,
        })
        this.checker = this.program.getTypeChecker()
        const sourcePaths = {
            wrapper: 'wrapper.ts',
            edgeServices: 'services.ts',
            edgeStorage: 'storage.ts',
            services: 'vendored/server-src/services/index.ts',
            storage: 'vendored/server-src/storage/backend-storage.ts',
            workflows: 'vendored/server-src/functions/workflows.ts',
        }
        this.sources = Object.fromEntries(
            Object.entries(sourcePaths).map(([name, file]) => {
                const source = this.program.getSourceFile(
                    path.join(this.shared, file),
                )
                if (!source) throw new Error(`Missing edge ${name} source`)
                return [name, source]
            }),
        )
        this.catalogs = {
            services: factoryObject(
                this.sources.services,
                'createBackendServices',
            ),
            storage: factoryObject(
                this.sources.storage,
                'createBackendStorage',
            ),
            workflows: factoryObject(
                this.sources.workflows,
                'createBackendWorkflows',
                'workflows',
            ),
        }
        // Request-scoped search bindings override only their selected recipes.
        this.boundWorkflows = factoryObject(
            this.sources.workflows,
            'bindSearchHandlerWorkflows',
        )
        this.boundWorkflowRecipes = new Map(
            this.boundWorkflows.object.properties
                .filter((node) => !ts.isSpreadAssignment(node))
                .map((node) => [propertyName(node), node]),
        )
        this.recipes = Object.fromEntries(
            groups.map((group) => [
                group,
                new Map(
                    this.catalogs[group].object.properties.map((node) => [
                        propertyName(node),
                        node,
                    ]),
                ),
            ]),
        )
        this.templateFiles = new Set(
            Object.values(this.sources).map((source) => source.fileName),
        )
    }

    analyze(entry) {
        const selected = Object.fromEntries(
            groups.map((group) => [group, new Set()]),
        )
        const visited = new Set()
        const activeFiles = new Set()
        const reasons = new Map()
        const { checker } = this
        let usesWrapper = false
        const select = (group, key, node) => {
            if (key === 'runtimeConfig' && group === 'services') return
            if (!this.recipes[group].has(key)) {
                // The backend contract contains capabilities not implemented by
                // the edge runtime. Do not silently synthesize them.
                throw new Error(
                    `${path.basename(path.dirname(entry))}: edge ${group}.${key} has no factory (${node.getSourceFile().fileName})`,
                )
            }
            selected[group].add(key)
            reasons.set(
                `${group}.${key}`,
                path.relative(this.root, node.getSourceFile().fileName),
            )
        }
        const classify = (symbol) => {
            for (const declaration of symbol?.declarations ?? []) {
                let parent = declaration.parent
                while (parent && !ts.isSourceFile(parent)) {
                    const name = parent.name?.text
                    if (
                        name === 'CoreServices' ||
                        name === 'BackendServicesModules' ||
                        name === 'EdgeServicesModules'
                    )
                        return 'services'
                    if (
                        name === 'BackendStorageModules' ||
                        name === 'EdgeStorageModules'
                    )
                        return 'storage'
                    if (
                        (name === 'FunctionHandlerDeps' ||
                            name === 'WrapperDeps') &&
                        symbol.name.endsWith('Workflow')
                    )
                        return 'workflows'
                    parent = parent.parent
                }
            }
        }
        const inspectProperty = (type, name, node) => {
            const symbol = checker.getPropertyOfType(
                checker.getNonNullableType(type),
                name,
            )
            const group = classify(symbol)
            if (group) select(group, name, node)
        }
        const inspectWholeObject = (type, node, includeWorkflows = true) => {
            for (const symbol of checker.getPropertiesOfType(
                checker.getNonNullableType(type),
            )) {
                const group = classify(symbol)
                if (group && (includeWorkflows || group !== 'workflows'))
                    select(group, symbol.name, node)
            }
        }
        const followSymbol = (symbol) => {
            if (!symbol) return
            if (symbol.flags & ts.SymbolFlags.Alias)
                symbol = checker.getAliasedSymbol(symbol)
            for (const declaration of symbol.declarations ?? []) {
                const source = declaration.getSourceFile()
                if (
                    !source.fileName.startsWith(this.root + path.sep) ||
                    source.isDeclarationFile ||
                    source.fileName.includes('/node_modules/')
                )
                    continue
                if (
                    source === this.sources.wrapper &&
                    symbol.name === 'createFunctionHandler'
                )
                    usesWrapper = true
                if (this.templateFiles.has(source.fileName)) continue
                if (
                    isType(declaration) ||
                    ts.isPropertySignature(declaration) ||
                    ts.isMethodSignature(declaration)
                )
                    continue
                activate(source)
                visit(declaration)
            }
        }
        const activate = (source) => {
            if (activeFiles.has(source.fileName)) return
            activeFiles.add(source.fileName)
            // Preserve dependencies of module initialization, including side-effect imports.
            for (const statement of source.statements) {
                if (
                    ts.isExpressionStatement(statement) ||
                    ts.isIfStatement(statement) ||
                    ts.isVariableStatement(statement)
                )
                    visit(statement)
                if (
                    ts.isImportDeclaration(statement) &&
                    !statement.importClause
                ) {
                    followSymbol(
                        checker.getSymbolAtLocation(statement.moduleSpecifier),
                    )
                }
            }
        }
        const visit = (node) => {
            if (!node || visited.has(node) || isType(node)) return
            visited.add(node)
            if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
                return
            if (ts.isPropertyAccessExpression(node))
                inspectProperty(
                    checker.getTypeAtLocation(node.expression),
                    node.name.text,
                    node,
                )
            if (ts.isElementAccessExpression(node)) {
                const argumentType = checker.getTypeAtLocation(
                    node.argumentExpression,
                )
                const choices = argumentType.isUnion()
                    ? argumentType.types
                    : [argumentType]
                if (choices.every((type) => type.isStringLiteral())) {
                    for (const type of choices)
                        inspectProperty(
                            checker.getTypeAtLocation(node.expression),
                            type.value,
                            node,
                        )
                } else
                    inspectWholeObject(
                        checker.getTypeAtLocation(node.expression),
                        node,
                    )
            }
            if (ts.isObjectBindingPattern(node)) {
                const type = checker.getTypeAtLocation(node)
                for (const binding of node.elements) {
                    if (binding.dotDotDotToken)
                        inspectWholeObject(type, binding)
                    else
                        inspectProperty(
                            type,
                            binding.propertyName?.text ?? binding.name.text,
                            binding,
                        )
                }
            }
            if (ts.isSpreadAssignment(node))
                inspectWholeObject(
                    checker.getTypeAtLocation(node.expression),
                    node,
                    false,
                )
            if (
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.expression.getText() === 'Object'
            ) {
                for (const argument of node.arguments)
                    inspectWholeObject(
                        checker.getTypeAtLocation(argument),
                        argument,
                    )
            }
            if (
                ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword
            ) {
                const specifier = node.arguments[0]
                if (!specifier || !ts.isStringLiteral(specifier)) {
                    // Sentry selects its external npm package specifier for Deno
                    // or Node at runtime; it cannot load application dependencies.
                    if (
                        !node
                            .getSourceFile()
                            .fileName.endsWith(
                                '/features/error-handling/services/sentry.ts',
                            )
                    ) {
                        throw new Error(
                            `Nonliteral dynamic import requires an explicit dependency contract: ${node.getSourceFile().fileName}`,
                        )
                    }
                } else followSymbol(checker.getSymbolAtLocation(specifier))
            }
            if (ts.isIdentifier(node))
                followSymbol(checker.getSymbolAtLocation(node))
            if (ts.isShorthandPropertyAssignment(node))
                followSymbol(checker.getShorthandAssignmentValueSymbol(node))
            runtimeChildren(node, visit)
        }
        const visitRecipe = (recipe) => {
            // Recipe-local bindings live in the canonical factory and are
            // deliberately excluded from ordinary application traversal.
            const localVisited = new Set()
            const walk = (node) => {
                if (!node || localVisited.has(node) || isType(node)) return
                localVisited.add(node)
                visit(node)
                if (ts.isIdentifier(node)) {
                    const symbol = ts.isShorthandPropertyAssignment(node.parent)
                        ? checker.getShorthandAssignmentValueSymbol(node.parent)
                        : checker.getSymbolAtLocation(node)
                    for (const declaration of symbol?.declarations ?? []) {
                        // Follow workflow references by property, not through
                        // the entire catalog or its request-bound copy.
                        if (
                            declaration === this.catalogs.workflows.binding ||
                            (ts.isVariableDeclaration(declaration) &&
                                ts.isIdentifier(declaration.name) &&
                                declaration.name.text === 'searchHandlers' &&
                                declaration.getSourceFile() ===
                                    this.sources.workflows)
                        )
                            continue
                        if (
                            this.templateFiles.has(
                                declaration.getSourceFile().fileName,
                            ) &&
                            !isType(declaration) &&
                            !ts.isPropertySignature(declaration)
                        )
                            walk(declaration)
                    }
                }
                runtimeChildren(node, walk)
            }
            walk(recipe)
        }

        const entrySource = this.program.getSourceFile(entry)
        visit(entrySource)
        // HTTP/auth infrastructure is shared by every profile. Only workflow
        // recipes and the full catalogs are excluded from this traversal.
        const visitInfrastructure = (node) => {
            if (isType(node) || ts.isImportDeclaration(node)) return
            if (
                ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword
            ) {
                const specifier = node.arguments[0]
                if (specifier && ts.isStringLiteral(specifier)) {
                    const source = this.program.getSourceFile(
                        path.resolve(this.shared, specifier.text),
                    )
                    if (source && !this.templateFiles.has(source.fileName))
                        visit(source)
                }
            }
            if (ts.isIdentifier(node))
                followSymbol(checker.getSymbolAtLocation(node))
            if (ts.isPropertyAccessExpression(node))
                inspectProperty(
                    checker.getTypeAtLocation(node.expression),
                    node.name.text,
                    node,
                )
            runtimeChildren(node, visitInfrastructure)
        }
        if (usesWrapper) {
            visitInfrastructure(this.sources.wrapper)
            // Accessed by the transport's authenticated internal-invoke closure.
            select('services', 'cloudFunctions', entrySource)
            // Shared configuration also comes from the workflow factory.
            select('workflows', 'mediaTranscriptionTimingLogs', entrySource)
            select('workflows', 'contentEnrichmentTiming', entrySource)
        }
        let previousSize = -1
        while (
            groups.reduce((sum, group) => sum + selected[group].size, 0) !==
            previousSize
        ) {
            previousSize = groups.reduce(
                (sum, group) => sum + selected[group].size,
                0,
            )
            for (const group of groups) {
                for (const key of selected[group]) {
                    visitRecipe(this.recipes[group].get(key))
                    if (group === 'workflows')
                        visitRecipe(this.boundWorkflowRecipes.get(key))
                }
            }
        }
        return {
            ...Object.fromEntries(
                groups.map((group) => [group, [...selected[group]].sort()]),
            ),
            reasons: Object.fromEntries([...reasons].sort()),
        }
    }

    specialize(kind, profile) {
        const source = this.sources[kind]
        const selected = new Set(profile[kind] ?? [])
        const catalogs = [this.catalogs[kind]]
        if (kind === 'workflows') catalogs.push(this.boundWorkflows)
        const transform = (context) => {
            const visitor = (node) => {
                if (catalogs.some((catalog) => node === catalog?.object))
                    return ts.factory.updateObjectLiteralExpression(
                        node,
                        node.properties.filter(
                            (property) =>
                                selected.has(propertyName(property)) ||
                                (node === this.boundWorkflows.object &&
                                    ts.isSpreadAssignment(property)),
                        ),
                    )
                const updated = ts.visitEachChild(node, visitor, context)
                if (catalogs.some((catalog) => node === catalog?.factory.body))
                    return ts.factory.updateBlock(
                        updated,
                        pruneLocals(updated.statements),
                    )
                return updated
            }
            return (root) => ts.visitNode(root, visitor)
        }
        const transformed = ts.transform(source, [transform])
        try {
            const roots =
                kind === 'wrapper'
                    ? ['createFunctionHandler', 'createDatabaseClient']
                    : [
                          this.catalogs[kind]?.factory.name.text ??
                              (kind === 'edgeServices'
                                  ? 'createEdgeServices'
                                  : 'createEdgeStorage'),
                      ]
            if (kind === 'workflows') roots.push('bindSearchHandlerWorkflows')
            return ts
                .createPrinter()
                .printFile(pruneModule(transformed.transformed[0], roots))
        } finally {
            transformed.dispose()
        }
    }
}
