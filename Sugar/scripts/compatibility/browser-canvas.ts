//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Identify browser-owned canvas operations while retaining observations on Comfy's graph canvas. */
import ts from 'typescript';

/** Resolve a readonly field only on this instance and only if all constructor writes are known. */
function localCanvasInitializer(
  checker: ts.TypeChecker,
  expression: ts.PropertyAccessExpression,
): ts.Expression | undefined {
  if (expression.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
  const field = checker.getSymbolAtLocation(expression.name)?.valueDeclaration;
  if (
    !field ||
    !ts.isPropertyDeclaration(field) ||
    !field.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword)
  )
    return;
  const owner = field.parent;
  let enclosing: ts.Node | undefined = expression;
  while (enclosing && !ts.isClassLike(enclosing)) enclosing = enclosing.parent;
  if (enclosing !== owner) return;
  const constructor = owner.members.find(
    (member): member is ts.ConstructorDeclaration =>
      ts.isConstructorDeclaration(member) && !!member.body,
  );

  let assigned = field.initializer;
  let uncertain = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.arguments.some((arg) => arg.kind === ts.SyntaxKind.ThisKeyword)
    )
      uncertain = true;
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (ts.isObjectLiteralExpression(node.left) || ts.isArrayLiteralExpression(node.left))
    )
      uncertain = true;
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) &&
      node.left.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      const target = ts.isPropertyAccessExpression(node.left)
        ? node.left.name
        : node.left.argumentExpression;
      if (
        checker.getSymbolAtLocation(target)?.valueDeclaration === field ||
        (ts.isElementAccessExpression(node.left) &&
          (!ts.isStringLiteralLike(target) ||
            target.text === field.name.getText().replace(/^['"]|['"]$/g, '')))
      ) {
        if (
          assigned ||
          node.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
          !ts.isExpressionStatement(node.parent) ||
          node.parent.parent !== constructor?.body ||
          !ts.isPropertyAccessExpression(node.left)
        )
          uncertain = true;
        else assigned = node.right;
      }
    }
    ts.forEachChild(node, visit);
  };
  if (constructor?.body) visit(constructor.body);
  return uncertain ? undefined : assigned;
}

/** Verify the browser declared the member and SugarCubes allocated the receiving canvas. */
export function isLocalBrowserCanvasMember(
  program: ts.Program,
  checker: ts.TypeChecker,
  receiver: ts.Expression,
  key: string,
): boolean {
  const property = checker.getTypeAtLocation(receiver).getNonNullableType().getProperty(key);
  if (
    !property?.declarations?.every((declaration) =>
      program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
    )
  )
    return false;
  const seen = new Set<ts.Symbol>();
  let origin = receiver;
  while (ts.isIdentifier(origin) || ts.isPropertyAccessExpression(origin)) {
    if (ts.isPropertyAccessExpression(origin)) {
      const symbol = checker.getSymbolAtLocation(origin.name);
      if (!symbol || seen.has(symbol)) return false;
      seen.add(symbol);
      const initializer = localCanvasInitializer(checker, origin);
      if (!initializer) return false;
      origin = initializer;
      continue;
    }
    const symbol = checker.getSymbolAtLocation(origin);
    const declaration = symbol?.valueDeclaration;
    if (
      !symbol ||
      seen.has(symbol) ||
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer
    )
      return false;
    seen.add(symbol);
    origin = declaration.initializer;
  }
  if (!ts.isCallExpression(origin) && !ts.isNewExpression(origin)) return false;
  const signature = checker.getResolvedSignature(origin)?.declaration;
  if (!signature || !program.isSourceFileDefaultLibrary(signature.getSourceFile())) return false;
  if (ts.isNewExpression(origin))
    return ts.isIdentifier(origin.expression) && origin.expression.text === 'OffscreenCanvas';
  const tag = origin.arguments[0];
  return (
    ts.isPropertyAccessExpression(origin.expression) &&
    origin.expression.name.text === 'createElement' &&
    tag !== undefined &&
    ts.isStringLiteralLike(tag) &&
    tag.text === 'canvas'
  );
}
