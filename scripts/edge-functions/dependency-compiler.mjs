import ts from "typescript";
import path from "node:path";
import {
  factoryObject,
  isType,
  propertyName,
} from "./dependency-compiler-helpers.mjs";
import { collectNames } from "./dependency-names.mjs";
import { pruneLocals, pruneModule } from "./dependency-pruning.mjs";

const groups = ["services", "storage", "workflows"];

export class EdgeDependencyCompiler {
  constructor({ root, functionsRoot, entries }) {
    this.root = root;
    this.shared = path.join(functionsRoot, "_shared");
    this.program = ts.createProgram(entries, {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      baseUrl: this.shared,
      paths: {
        "@shared/*": ["*"],
        "@app/common/*": ["../../../common/src/*"],
        "~/*": ["../../src/*"],
      },
      allowImportingTsExtensions: true,
      allowJs: true,
      resolveJsonModule: true,
      skipLibCheck: true,
      noEmit: true,
    });
    this.checker = this.program.getTypeChecker();
    const sourcePaths = {
      wrapper: "wrapper.ts",
      edgeServices: "services.ts",
      edgeStorage: "storage.ts",
      services: "../../src/features/core/live/backend-services.ts",
      storage: "../../src/features/core/live/backend-storage.ts",
      workflows: "../../src/features/core/live/workflows.ts",
    };
    this.sources = Object.fromEntries(
      Object.entries(sourcePaths).map(([name, file]) => {
        const source = this.program.getSourceFile(path.join(this.shared, file));
        if (!source) throw new Error(`Missing edge ${name} source`);
        return [name, source];
      }),
    );
    this.catalogs = {
      services: factoryObject(this.sources.services, "createBackendServices"),
      storage: factoryObject(this.sources.storage, "createBackendStorage"),
      workflows: factoryObject(
        this.sources.workflows,
        "createBackendWorkflows",
        "workflows",
      ),
    };
    // Request-scoped search bindings override only their selected recipes.
    this.boundWorkflows = factoryObject(
      this.sources.workflows,
      "bindSearchHandlerWorkflows",
    );
    this.boundWorkflowRecipes = new Map(
      this.boundWorkflows.object.properties
        .filter((node) => !ts.isSpreadAssignment(node))
        .map((node) => [propertyName(node), node]),
    );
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
    );
    this.templateFiles = new Set(
      Object.values(this.sources).map((source) => source.fileName),
    );
    const names = collectNames(
      this.program
        .getSourceFiles()
        .filter((source) => this.#isApplicationSource(source)),
    );
    this.#contractNames = names.contract;
    this.#declaredNames = names.declared;
  }

  // What the checker says about a declaration is the same for every entry,
  // and the functions share most of their modules. So each declaration is
  // read once, into the dependencies that it selects and the declarations
  // that it leads to. The analysis of an entry only follows these links.
  #units = new Map();
  #groups = new Map();
  #recipeUnits = new Map();
  #infrastructure;
  #specialized = new Map();
  #contractNames;
  #declaredNames;

  #isApplicationSource(source) {
    return (
      source.fileName.startsWith(this.root + path.sep) &&
      !source.isDeclarationFile &&
      !source.fileName.includes("/node_modules/")
    );
  }

  #classify(symbol) {
    if (!symbol) return undefined;
    if (!this.#groups.has(symbol))
      this.#groups.set(symbol, this.#findGroup(symbol));
    return this.#groups.get(symbol);
  }

  #findGroup(symbol) {
    for (const declaration of symbol.declarations ?? []) {
      let parent = declaration.parent;
      while (parent && !ts.isSourceFile(parent)) {
        const name = parent.name?.text;
        if (
          name === "CoreServices" ||
          name === "BackendServicesModules" ||
          name === "EdgeServicesModules"
        )
          return "services";
        if (name === "BackendStorageModules" || name === "EdgeStorageModules")
          return "storage";
        if (
          (name === "FunctionHandlerDeps" || name === "WrapperDeps") &&
          symbol.name.endsWith("Workflow")
        )
          return "workflows";
        parent = parent.parent;
      }
    }
    return undefined;
  }

  // The declarations that the analysis enters through a symbol.
  #targetsOf(symbol) {
    if (!symbol) return [];
    const resolved =
      symbol.flags & ts.SymbolFlags.Alias
        ? this.checker.getAliasedSymbol(symbol)
        : symbol;
    return (resolved.declarations ?? []).filter((declaration) => {
      const source = declaration.getSourceFile();
      if (!this.#isApplicationSource(source)) return false;
      if (this.templateFiles.has(source.fileName))
        return this.#createsHandler(declaration);
      return (
        !isType(declaration) &&
        !ts.isPropertySignature(declaration) &&
        !ts.isMethodSignature(declaration)
      );
    });
  }

  #createsHandler(declaration) {
    return (
      declaration.getSourceFile() === this.sources.wrapper &&
      propertyName(declaration) === "createFunctionHandler"
    );
  }

  #propertySelections(getType, name, node) {
    if (!this.#contractNames.has(name)) return [];
    const group = this.#classify(
      this.checker.getPropertyOfType(
        this.checker.getNonNullableType(getType()),
        name,
      ),
    );
    return group ? [{ group, key: name, node }] : [];
  }

  #objectSelections(type, node, includeWorkflows = true) {
    return this.checker
      .getPropertiesOfType(this.checker.getNonNullableType(type))
      .flatMap((symbol) => {
        const group = this.#classify(symbol);
        return group && (includeWorkflows || group !== "workflows")
          ? [{ group, key: symbol.name, node }]
          : [];
      });
  }

  // What one node contributes by itself.
  #readNode(node, { selections, targets }) {
    const { checker } = this;
    const follow = (symbol) => {
      for (const target of this.#targetsOf(symbol)) targets.add(target);
    };
    if (ts.isPropertyAccessExpression(node))
      selections.push(
        ...this.#propertySelections(
          () => checker.getTypeAtLocation(node.expression),
          node.name.text,
          node,
        ),
      );
    if (ts.isElementAccessExpression(node)) {
      const argumentType = checker.getTypeAtLocation(node.argumentExpression);
      const choices = argumentType.isUnion()
        ? argumentType.types
        : [argumentType];
      if (choices.every((type) => type.isStringLiteral())) {
        for (const type of choices)
          selections.push(
            ...this.#propertySelections(
              () => checker.getTypeAtLocation(node.expression),
              type.value,
              node,
            ),
          );
      } else
        selections.push(
          ...this.#objectSelections(
            checker.getTypeAtLocation(node.expression),
            node,
          ),
        );
    }
    if (ts.isObjectBindingPattern(node)) {
      for (const binding of node.elements) {
        if (binding.dotDotDotToken)
          selections.push(
            ...this.#objectSelections(checker.getTypeAtLocation(node), binding),
          );
        else
          selections.push(
            ...this.#propertySelections(
              () => checker.getTypeAtLocation(node),
              binding.propertyName?.text ?? binding.name.text,
              binding,
            ),
          );
      }
    }
    if (ts.isSpreadAssignment(node))
      selections.push(
        ...this.#objectSelections(
          checker.getTypeAtLocation(node.expression),
          node,
          false,
        ),
      );
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText() === "Object"
    ) {
      for (const argument of node.arguments)
        selections.push(
          ...this.#objectSelections(
            checker.getTypeAtLocation(argument),
            argument,
          ),
        );
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const specifier = node.arguments[0];
      if (!specifier || !ts.isStringLiteral(specifier))
        throw new Error(
          `Nonliteral dynamic import requires an explicit dependency contract: ${node.getSourceFile().fileName}`,
        );
      follow(checker.getSymbolAtLocation(specifier));
    }
    if (ts.isIdentifier(node) && this.#canLeadToDeclaration(node))
      follow(checker.getSymbolAtLocation(node));
    if (ts.isShorthandPropertyAssignment(node))
      follow(checker.getShorthandAssignmentValueSymbol(node));
  }

  #canLeadToDeclaration(identifier) {
    const { parent } = identifier;
    return (
      !ts.isPropertyAccessExpression(parent) ||
      parent.name !== identifier ||
      this.#declaredNames.has(identifier.text)
    );
  }

  // Everything below a declaration, or for a whole module its complete source.
  #unitOf(declaration) {
    let unit = this.#units.get(declaration);
    if (unit) return unit;
    unit = this.#readUnit([declaration]);
    // They were read as part of this declaration.
    for (const target of unit.targets) {
      if (ts.findAncestor(target, (node) => node === declaration))
        unit.targets.delete(target);
    }
    this.#units.set(declaration, unit);
    return unit;
  }

  #readUnit(roots) {
    const unit = { selections: [], targets: new Set() };
    const visit = (node) => {
      if (isType(node)) return;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      this.#readNode(node, unit);
      ts.forEachChild(node, visit);
    };
    roots.forEach(visit);
    return unit;
  }

  // The dependencies of module initialization, including side-effect imports.
  #initializationOf(source) {
    const key = `initialization ${source.fileName}`;
    if (!this.#units.has(key)) {
      const unit = this.#readUnit(
        source.statements.filter(
          (statement) =>
            ts.isExpressionStatement(statement) ||
            ts.isIfStatement(statement) ||
            ts.isVariableStatement(statement),
        ),
      );
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || statement.importClause)
          continue;
        const symbol = this.checker.getSymbolAtLocation(
          statement.moduleSpecifier,
        );
        for (const target of this.#targetsOf(symbol)) unit.targets.add(target);
      }
      this.#units.set(key, unit);
    }
    return this.#units.get(key);
  }

  // Recipe-local bindings live in the canonical factory and are deliberately
  // excluded from ordinary application traversal.
  #recipeUnitsOf(recipe) {
    const known = this.#recipeUnits.get(recipe);
    if (known) return known;
    const { checker } = this;
    const units = [];
    const walked = new Set();
    const enter = (root) => {
      if (walked.has(root) || isType(root)) return;
      units.push(this.#unitOf(root));
      walk(root);
    };
    const walk = (node) => {
      if (walked.has(node) || isType(node)) return;
      walked.add(node);
      if (ts.isIdentifier(node)) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
        for (const declaration of symbol?.declarations ?? []) {
          // Follow workflow references by property, not through the entire
          // catalog or its request-bound copy.
          if (
            declaration === this.catalogs.workflows.binding ||
            (ts.isVariableDeclaration(declaration) &&
              ts.isIdentifier(declaration.name) &&
              declaration.name.text === "searchHandlers" &&
              declaration.getSourceFile() === this.sources.workflows)
          )
            continue;
          if (
            this.templateFiles.has(declaration.getSourceFile().fileName) &&
            !ts.isPropertySignature(declaration)
          )
            enter(declaration);
        }
      }
      ts.forEachChild(node, walk);
    };
    if (recipe) enter(recipe);
    this.#recipeUnits.set(recipe, units);
    return units;
  }

  // HTTP/auth infrastructure is shared by every profile. Only workflow
  // recipes and the full catalogs are excluded from this traversal.
  #infrastructureUnit() {
    if (this.#infrastructure) return this.#infrastructure;
    const { checker } = this;
    const unit = { selections: [], targets: new Set() };
    const visit = (node) => {
      if (isType(node) || ts.isImportDeclaration(node)) return;
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const specifier = node.arguments[0];
        if (specifier && ts.isStringLiteral(specifier)) {
          const source =
            checker.getSymbolAtLocation(specifier)?.valueDeclaration;
          if (source && !this.templateFiles.has(source.fileName))
            unit.targets.add(source);
        }
      }
      if (ts.isIdentifier(node)) {
        const symbol = checker.getSymbolAtLocation(node);
        for (const target of this.#targetsOf(symbol)) unit.targets.add(target);
      }
      if (ts.isPropertyAccessExpression(node))
        unit.selections.push(
          ...this.#propertySelections(
            () => checker.getTypeAtLocation(node.expression),
            node.name.text,
            node,
          ),
        );
      ts.forEachChild(node, visit);
    };
    visit(this.sources.wrapper);
    this.#infrastructure = unit;
    return unit;
  }

  analyze(entry) {
    const selected = Object.fromEntries(
      groups.map((group) => [group, new Set()]),
    );
    const reasons = new Map();
    const select = ({ group, key, node }) => {
      if (key === "runtimeConfig" && group === "services") return;
      if (!this.recipes[group].has(key)) {
        // The backend contract contains capabilities not implemented by
        // the edge runtime. Do not silently synthesize them.
        throw new Error(
          `${path.basename(path.dirname(entry))}: edge ${group}.${key} has no factory (${node.getSourceFile().fileName})`,
        );
      }
      if (selected[group].has(key)) return;
      selected[group].add(key);
      reasons.set(
        `${group}.${key}`,
        path.relative(this.root, node.getSourceFile().fileName),
      );
    };
    let usesWrapper = false;
    const entered = new Set();
    const enter = (declaration) => {
      const pending = [declaration];
      while (pending.length) {
        const next = pending.pop();
        if (entered.has(next)) continue;
        entered.add(next);
        const source = next.getSourceFile();
        if (this.#createsHandler(next)) {
          usesWrapper = true;
          continue;
        }
        if (next !== source && !entered.has(source.fileName)) {
          entered.add(source.fileName);
          follow(this.#initializationOf(source), pending);
        }
        follow(this.#unitOf(next), pending);
      }
    };
    const follow = (unit, pending) => {
      unit.selections.forEach(select);
      for (const target of unit.targets) {
        if (!entered.has(target)) pending.push(target);
      }
    };
    const include = (unit) => {
      const targets = [];
      follow(unit, targets);
      targets.forEach(enter);
    };

    const entrySource = this.program.getSourceFile(entry);
    enter(entrySource);
    if (usesWrapper) {
      include(this.#infrastructureUnit());
      // Accessed by the transport's authenticated internal-invoke closure.
      select({ group: "services", key: "cloudFunctions", node: entrySource });
      // Shared configuration also comes from the workflow factory.
      for (const key of [
        "mediaTranscriptionTimingLogs",
        "contentEnrichmentTiming",
      ])
        select({ group: "workflows", key, node: entrySource });
    }
    // A recipe can select more dependencies, also of an earlier group.
    const included = new Set();
    let previousSize = -1;
    while (included.size !== previousSize) {
      previousSize = included.size;
      for (const group of groups) {
        for (const key of selected[group]) {
          const recipe = this.recipes[group].get(key);
          if (included.has(recipe)) continue;
          included.add(recipe);
          this.#recipeUnitsOf(recipe).forEach(include);
          if (group === "workflows")
            this.#recipeUnitsOf(this.boundWorkflowRecipes.get(key)).forEach(
              include,
            );
        }
      }
    }
    return {
      ...Object.fromEntries(
        groups.map((group) => [group, [...selected[group]].sort()]),
      ),
      reasons: Object.fromEntries([...reasons].sort()),
    };
  }

  // Many functions select the same dependencies, and printing a template is
  // slow, so equal selections share one result.
  templates(profile) {
    return new Map(
      Object.keys(this.sources).map((kind) => {
        const key = `${kind} ${(profile[kind] ?? []).join(" ")}`;
        if (!this.#specialized.has(key))
          this.#specialized.set(key, this.specialize(kind, profile));
        return [this.sources[kind].fileName, this.#specialized.get(key)];
      }),
    );
  }

  specialize(kind, profile) {
    const source = this.sources[kind];
    const selected = new Set(profile[kind] ?? []);
    const catalogs = [this.catalogs[kind]];
    if (kind === "workflows") catalogs.push(this.boundWorkflows);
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
          );
        const updated = ts.visitEachChild(node, visitor, context);
        if (catalogs.some((catalog) => node === catalog?.factory.body))
          return ts.factory.updateBlock(
            updated,
            pruneLocals(updated.statements),
          );
        return updated;
      };
      return (root) => ts.visitNode(root, visitor);
    };
    const transformed = ts.transform(source, [transform]);
    try {
      const roots =
        kind === "wrapper"
          ? ["createFunctionHandler", "createDatabaseClient"]
          : [
              this.catalogs[kind]?.factory.name.text ??
                (kind === "edgeServices"
                  ? "createEdgeServices"
                  : "createEdgeStorage"),
            ];
      if (kind === "workflows") roots.push("bindSearchHandlerWorkflows");
      return ts
        .createPrinter()
        .printFile(pruneModule(transformed.transformed[0], roots));
    } finally {
      transformed.dispose();
    }
  }
}
