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
/** Distinguish forwarding documented Comfy data from inspecting or changing its representation. */
import { relative, sep } from 'node:path';
import ts from 'typescript';
import { hostTypes } from './frontend-host-signatures.js';

/**
 * A receiver typed as a class that a first-party frontend module implements is a local
 * collaborator: its members are SugarCubes code, and the host contact happens, if at all, where
 * that class is implemented and is inventoried there. An interface or type alias only describes a
 * shape, which may be the host's, so a receiver typed by one stays host contact.
 */
export function localCollaborator(checker: ts.TypeChecker, receiver: ts.Expression): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const symbol = type.getSymbol();
  const declarations = symbol?.declarations ?? [];
  return (
    declarations.length > 0 &&
    ((symbol?.flags ?? 0) & ts.SymbolFlags.Class) !== 0 &&
    !hostTypes.test(symbol?.name ?? '') &&
    !declaredHostType(type) &&
    declarations.every(
      (decl) =>
        !decl.getSourceFile().isDeclarationFile &&
        relative(process.cwd(), decl.getSourceFile().fileName)
          .split(sep)
          .join('/')
          .startsWith('frontend/'),
    )
  );
}
function declaredHostType(type: ts.Type): boolean {
  return !!type
    .getSymbol()
    ?.declarations?.some(
      (decl) =>
        relative(process.cwd(), decl.getSourceFile().fileName).split(sep).join('/') ===
        'frontend/comfyui/ui/types/graph.ts',
    );
}

/** A direct read of a field declared by the component's typed Comfy frontend contract. */
export function plainHostDataRead(
  checker: ts.TypeChecker,
  node: ts.Node,
  type: ts.Type,
  consumes: (use: ts.Identifier) => boolean = (use) => inspectsRepresentation(checker, use),
): boolean {
  const plain =
    ts.isReturnStatement(node.parent) ||
    (ts.isArrowFunction(node.parent) && node.parent.body === node) ||
    (ts.isVariableDeclaration(node.parent) &&
      node.parent.initializer === node &&
      ts.isIdentifier(node.parent.name));
  return plain && declaredHostType(type) && !consumesAliasedHostData(checker, node, consumes);
}

/** A typed host handle has its own inventoried members. Opaque records expose their shape here. */
function inspectsRepresentation(checker: ts.TypeChecker, use: ts.Identifier): boolean {
  const value = enclosingExpression(use);
  const site = value.parent;
  if (
    (ts.isPropertyAccessExpression(site) || ts.isElementAccessExpression(site)) &&
    site.expression === value
  ) {
    const receiver = checker.getNonNullableType(checker.getTypeAtLocation(value));
    const members = receiver.isIntersection() ? receiver.types : [receiver];
    return (
      !members.some(declaredHostType) &&
      !(
        receiver.flags &
        (ts.TypeFlags.StringLike |
          ts.TypeFlags.NumberLike |
          ts.TypeFlags.BooleanLike |
          ts.TypeFlags.BigIntLike |
          ts.TypeFlags.ESSymbolLike)
      )
    );
  }
  if (ts.isBinaryExpression(site) && site.operatorToken.kind === ts.SyntaxKind.InKeyword)
    return site.right === value;
  if (
    ts.isSpreadAssignment(site) ||
    ts.isSpreadElement(site) ||
    ts.isForOfStatement(site) ||
    ts.isForInStatement(site)
  )
    return site.expression === value;
  if (ts.isVariableDeclaration(site) && !ts.isIdentifier(site.name)) return true;
  if (!ts.isCallExpression(site)) return false;
  const signature = checker.getResolvedSignature(site)?.getDeclaration();
  if (!signature) return false;
  const source = signature.getSourceFile();
  if (!source.hasNoDefaultLib) return false;
  if (ts.isModuleBlock(signature.parent))
    return (
      ts.isModuleDeclaration(signature.parent.parent) &&
      signature.parent.parent.name.getText() === 'Reflect' &&
      site.arguments[0] === value
    );
  if (!ts.isInterfaceDeclaration(signature.parent)) return false;
  const owner = signature.parent.name.text;
  if (!signature.name || !ts.isIdentifier(signature.name)) return false;
  const method = signature.name.text;
  if (owner === 'ObjectConstructor' && method === 'assign') return site.arguments.includes(value);
  if (site.arguments[0] !== value) return false;
  return (
    (owner === 'ObjectConstructor' && method !== 'is') ||
    (owner === 'ArrayConstructor' && method === 'isArray')
  );
}

function enclosingExpression(read: ts.Expression): ts.Expression {
  let value = read;
  while (
    ts.isParenthesizedExpression(value.parent) ||
    ts.isAsExpression(value.parent) ||
    ts.isTypeAssertionExpression(value.parent) ||
    ts.isNonNullExpression(value.parent) ||
    ts.isSatisfiesExpression(value.parent)
  )
    value = value.parent;
  return value;
}
/**
 * A local name for documented input data stays a plain read only while consumers forward it.
 * Indexing, inspecting its shape, passing it to unknown code, or mutating an alias uses the native data contract.
 */
function consumesAliasedHostData(
  checker: ts.TypeChecker,
  read: ts.Node,
  consumes: (use: ts.Identifier) => boolean,
  seen = new Set<ts.Symbol>(),
): boolean {
  const binding = read.parent;
  if (
    !ts.isVariableDeclaration(binding) ||
    binding.initializer !== read ||
    !ts.isIdentifier(binding.name)
  )
    return false;
  const symbol = checker.getSymbolAtLocation(binding.name);
  if (!symbol || seen.has(symbol)) return false;
  seen.add(symbol);
  const name = binding.name.text;
  const inspect = (node: ts.Node): boolean | undefined => {
    if (ts.isIdentifier(node) && node.text === name && node !== binding.name) {
      const use = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      if (use === symbol) {
        const alias = enclosingExpression(node);
        if (
          ts.isVariableDeclaration(alias.parent) &&
          alias.parent.initializer === alias &&
          ts.isIdentifier(alias.parent.name)
        )
          return consumesAliasedHostData(checker, alias, consumes, seen) || undefined;
        if (
          !ts.isReturnStatement(node.parent) &&
          !(ts.isArrowFunction(node.parent) && node.parent.body === node) &&
          consumes(node)
        )
          return true;
      }
    }
    return ts.forEachChild(node, inspect);
  };
  return inspect(binding.getSourceFile()) === true;
}

/** Trace a widget to the field declared by a loader, including local aliases for either. */
export function loaderFileWidget(checker: ts.TypeChecker, receiver: ts.Expression): boolean {
  const initializer = (expression: ts.Expression): ts.Expression => {
    let value = expression;
    const seen = new Set<ts.Node>();
    while (!seen.has(value)) {
      seen.add(value);
      if (
        ts.isParenthesizedExpression(value) ||
        ts.isAsExpression(value) ||
        ts.isNonNullExpression(value) ||
        ts.isSatisfiesExpression(value)
      ) {
        value = value.expression;
        continue;
      }
      if (!ts.isIdentifier(value)) break;
      const decl = checker.getSymbolAtLocation(value)?.valueDeclaration;
      if (
        !decl ||
        !ts.isVariableDeclaration(decl) ||
        !decl.initializer ||
        !ts.isVariableDeclarationList(decl.parent) ||
        !(decl.parent.flags & ts.NodeFlags.Const)
      )
        break;
      value = decl.initializer;
    }
    return value;
  };
  const lookup = initializer(receiver);
  if (!ts.isCallExpression(lookup) || !lookup.arguments[1]) return false;
  const declaration = checker.getResolvedSignature(lookup)?.getDeclaration();
  if (
    !declaration ||
    !ts.isFunctionDeclaration(declaration) ||
    declaration.name?.text !== 'findComfyNodeWidget' ||
    relative(process.cwd(), declaration.getSourceFile().fileName).split(sep).join('/') !==
      'frontend/comfyui/ui/graph/ComfyNodeWidgets.ts'
  )
    return false;
  const field = initializer(lookup.arguments[1]);
  if (!(ts.isPropertyAccessExpression(field) || ts.isElementAccessExpression(field))) return false;
  const key = ts.isPropertyAccessExpression(field)
    ? field.name.text
    : ts.isStringLiteralLike(field.argumentExpression)
      ? field.argumentExpression.text
      : undefined;
  if (key !== 'field') return false;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(field.expression));
  return !!type
    .getProperty('field')
    ?.declarations?.some(
      (property) =>
        relative(process.cwd(), property.getSourceFile().fileName).split(sep).join('/') ===
        'frontend/comfyui/ui/input_canvas/domain/InputLoader.ts',
    );
}

/** Verify that a documented data read is only forwarded, including through local aliases. */
export function forwardsNativeData(
  checker: ts.TypeChecker,
  type: ts.Type,
  site: ts.Node | undefined,
): boolean {
  if (!site || type.getSymbol()?.name !== 'ComfyNode') return false;
  const access =
    ts.isElementAccessExpression(site.parent) && site.parent.argumentExpression === site
      ? site.parent
      : site;
  return (
    (ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) &&
    plainHostDataRead(checker, access, type, () => true)
  );
}
