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
/** Inspect the extension object actually supplied to Comfy's registration method. */
import ts from 'typescript';

function initializer(checker: ts.TypeChecker, expression: ts.Expression): ts.Expression {
  const seen = new Set<ts.Node>();
  let value = expression;
  while (!seen.has(value)) {
    seen.add(value);
    if (
      ts.isParenthesizedExpression(value) ||
      ts.isAsExpression(value) ||
      ts.isSatisfiesExpression(value)
    ) {
      value = value.expression;
      continue;
    }
    if (!ts.isIdentifier(value)) break;
    let symbol = checker.getSymbolAtLocation(value);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const declaration = symbol?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) break;
    value = declaration.initializer;
  }
  return value;
}

export function registeredFields(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
  record: (node: ts.Node, kind: string, assumption: string) => void,
): string | undefined {
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (
    !declaration ||
    !ts.isMethodSignature(declaration) ||
    declaration.name.getText() !== 'registerExtension' ||
    !ts.isInterfaceDeclaration(declaration.parent)
  )
    return;
  const origin = declaration.getSourceFile().fileName.replaceAll('\\', '/');
  const owner = declaration.parent.name.text;
  if (
    !(owner === 'ComfyApp' && origin.endsWith('/types/comfyui/app.d.ts')) &&
    !(owner === 'SugarCubesHostApp' && origin.endsWith('/frontend/comfyui/ui/types/extension.ts'))
  )
    return;
  const argument = call.arguments[0];
  if (!argument) return;
  const value = initializer(checker, argument);
  if (!ts.isObjectLiteralExpression(value)) {
    record(call, 'unresolved extension registration', argument.getText());
    return;
  }
  const type = checker.getTypeAtLocation(value);
  const name = type.getProperty('name')?.valueDeclaration;
  const nameValue =
    name && ts.isPropertyAssignment(name) ? initializer(checker, name.initializer) : undefined;
  const id = nameValue && ts.isStringLiteralLike(nameValue) ? nameValue.text : argument.getText();
  if (!nameValue || !ts.isStringLiteralLike(nameValue))
    record(call, 'unresolved extension identity', id);
  record(call, 'register host extension', id);
  for (const field of type.getProperties()) {
    const site = field.valueDeclaration ?? value;
    const member = checker.getTypeOfSymbolAtLocation(field, site);
    const callable = checker.getNonNullableType(member).getCallSignatures().length > 0;
    record(
      site,
      callable ? 'registered extension hook' : 'registered extension field',
      id + '.' + field.name,
    );
  }
  return id;
}
