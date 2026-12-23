import ts from "typescript";

export function isType(node) {
  if (
    ts.isExpressionWithTypeArguments(node) &&
    node.parent?.token === ts.SyntaxKind.ExtendsKeyword &&
    (ts.isClassDeclaration(node.parent.parent) ||
      ts.isClassExpression(node.parent.parent))
  )
    return false;
  return (
    ts.isTypeNode(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isImportTypeNode(node)
  );
}

export function propertyName(node) {
  return node.name &&
    (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
    ? node.name.text
    : undefined;
}

export function factoryObject(source, factoryName, catalogName) {
  const factory = source.statements.find(
    (statement) =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === factoryName,
  );
  const returned = factory?.body?.statements.find(
    (statement) =>
      ts.isReturnStatement(statement) &&
      ts.isObjectLiteralExpression(statement.expression),
  );
  const catalog = catalogName
    ? factory?.body?.statements
        .filter(ts.isVariableStatement)
        .flatMap((statement) => statement.declarationList.declarations)
        .find(
          (declaration) =>
            ts.isIdentifier(declaration.name) &&
            declaration.name.text === catalogName,
        )
    : undefined;
  const object = catalogName ? catalog?.initializer : returned?.expression;
  if (!object || !ts.isObjectLiteralExpression(object)) {
    throw new Error(`Missing object factory ${factoryName}`);
  }
  return { factory, object, binding: catalog };
}
