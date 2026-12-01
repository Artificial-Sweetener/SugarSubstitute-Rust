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
/** Trace access to the saved workflow's definitions.subgraphs collection independently of live registries. */
import ts from 'typescript';

function named(checker: ts.TypeChecker, key: ts.Node | undefined, name: string): boolean {
  if (!key) return false;
  if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) return key.text === name;
  const type = checker.getTypeAtLocation(ts.isComputedPropertyName(key) ? key.expression : key);
  return type.isStringLiteral() && type.value === name;
}

/** Resolve literal keys, destructuring, aliases and captured envelopes without following mutable locals. */
export function savedDefinitionEnvelope(checker: ts.TypeChecker, root: ts.Node): boolean {
  const seen = new Set<ts.Node>();
  function from(value: ts.Node | undefined): boolean {
    if (!value || seen.has(value)) return false;
    seen.add(value);
    if (ts.isPropertyAccessExpression(value)) return value.name.text === 'definitions';
    if (ts.isElementAccessExpression(value)) {
      const key = checker.getTypeAtLocation(value.argumentExpression);
      return key.isStringLiteral() && key.value === 'definitions';
    }
    if (
      ts.isAsExpression(value) ||
      ts.isParenthesizedExpression(value) ||
      ts.isNonNullExpression(value) ||
      ts.isSatisfiesExpression(value)
    )
      return from(value.expression);
    if (ts.isObjectBindingPattern(value)) {
      const binding = value.parent;
      if (ts.isBindingElement(binding))
        return named(checker, binding.propertyName ?? binding.name, 'definitions');
      return ts.isVariableDeclaration(binding) && from(binding.initializer);
    }
    if (ts.isIdentifier(value)) {
      const binding = checker.getSymbolAtLocation(value)?.valueDeclaration;
      if (binding && ts.isBindingElement(binding))
        return named(checker, binding.propertyName ?? binding.name, 'definitions');
      return (
        !!binding &&
        ts.isVariableDeclaration(binding) &&
        ts.isVariableDeclarationList(binding.parent) &&
        !!(binding.parent.flags & ts.NodeFlags.Const) &&
        from(binding.initializer)
      );
    }
    if (ts.isConditionalExpression(value)) return from(value.whenTrue) || from(value.whenFalse);
    if (
      ts.isBinaryExpression(value) &&
      [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
        value.operatorToken.kind,
      )
    )
      return from(value.left) || from(value.right);
    if (ts.isObjectLiteralExpression(value)) {
      if (ts.isPropertyAssignment(value.parent) && named(checker, value.parent.name, 'definitions'))
        return true;
      return value.properties.some(
        (property) => ts.isSpreadAssignment(property) && from(property.expression),
      );
    }
    if (ts.isCallExpression(value)) {
      const decl = checker.getResolvedSignature(value)?.declaration;
      if (
        decl &&
        ts.isFunctionDeclaration(decl) &&
        decl.name?.text === 'get' &&
        ts.isModuleBlock(decl.parent) &&
        ts.isModuleDeclaration(decl.parent.parent) &&
        decl.parent.parent.name.getText() === 'Reflect' &&
        decl.getSourceFile().hasNoDefaultLib
      ) {
        const key = value.arguments[1] && checker.getTypeAtLocation(value.arguments[1]);
        return !!key?.isStringLiteral() && key.value === 'definitions';
      }
      if (decl && ts.isFunctionDeclaration(decl) && decl.body?.statements.length === 1) {
        const statement = decl.body.statements[0];
        return !!statement && ts.isReturnStatement(statement) && from(statement.expression);
      }
    }
    return false;
  }
  return from(root);
}
