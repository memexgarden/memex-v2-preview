import ts from "typescript";
import { isType } from "./dependency-compiler-helpers.mjs";

function runtimeChildren(node, visit) {
  if (isType(node)) return;
  ts.forEachChild(node, visit);
}

function identifiers(node) {
  const names = new Set();
  function visit(child) {
    if (ts.isIdentifier(child)) names.add(child.text);
    runtimeChildren(child, visit);
  }
  visit(node);
  return names;
}

export function pruneModule(source, rootNames) {
  const named = new Map();
  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement)
    ) {
      if (statement.name) named.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name))
          throw new Error("Catalog modules must use named top-level bindings");
        named.set(declaration.name.text, declaration);
      }
    }
  }
  const needed = new Set(rootNames);
  for (const name of needed) {
    const declaration = named.get(name);
    if (declaration)
      for (const dependency of identifiers(declaration)) needed.add(dependency);
  }
  const statements = source.statements.flatMap((statement) => {
    if (isType(statement) || ts.isExportDeclaration(statement)) return [];
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (!clause) return [statement];
      if (clause.isTypeOnly) return [];
      const defaultImport =
        clause.name && needed.has(clause.name.text) ? clause.name : undefined;
      let bindings = clause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        const elements = bindings.elements.filter(
          (item) => !item.isTypeOnly && needed.has(item.name.text),
        );
        bindings = elements.length
          ? ts.factory.updateNamedImports(bindings, elements)
          : undefined;
      } else if (bindings && !needed.has(bindings.name.text))
        bindings = undefined;
      if (!defaultImport && !bindings) return [];
      return [
        ts.factory.updateImportDeclaration(
          statement,
          statement.modifiers,
          ts.factory.updateImportClause(clause, false, defaultImport, bindings),
          statement.moduleSpecifier,
          statement.attributes,
        ),
      ];
    }
    if (ts.isVariableStatement(statement)) {
      const declarations = statement.declarationList.declarations.filter(
        (item) => needed.has(item.name.text),
      );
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
        : [];
    }
    if (statement.name && !needed.has(statement.name.text)) return [];
    return [statement];
  });
  return ts.factory.updateSourceFile(source, statements);
}

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isBindingElement(element) ? bindingNames(element.name) : [],
  );
}

// Catalog initializers are construction recipes, so an unselected initializer
// must not run. Retain the lexical dependency closure of the selected recipes.
export function pruneLocals(statements) {
  const declarations = new Map();
  const roots = [];
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name))
          declarations.set(name, declaration);
      }
    } else roots.push(statement);
  }
  const needed = new Set(roots.flatMap((root) => [...identifiers(root)]));
  for (const name of needed) {
    const declaration = declarations.get(name);
    if (declaration?.initializer) {
      for (const dependency of identifiers(declaration.initializer))
        needed.add(dependency);
    }
  }
  return statements.flatMap((statement) => {
    if (!ts.isVariableStatement(statement)) return [statement];
    const selected = statement.declarationList.declarations.filter(
      (declaration) =>
        bindingNames(declaration.name).some((name) => needed.has(name)),
    );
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
      : [];
  });
}
