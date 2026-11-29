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
/** Trace native LiteGraph prototypes through constructor aliases, casts and historical fallbacks. */
import ts from 'typescript';

const classes = new Set(['LGraphGroup', 'LGraphCanvas', 'LGraphNode', 'LGraph']);

/** Resolve members by the constructor supplied by LiteGraph, even when an adapter erases its type. */
export class NativePrototypes {
  readonly #cache = new WeakMap<ts.Node, readonly string[]>();

  constructor(private readonly checker: ts.TypeChecker) {}

  /** Return every native constructor whose prototype can reach this expression. */
  owners(receiver: ts.Node): string[] {
    return this.#origins(receiver)
      .filter((origin) => origin.endsWith('.prototype'))
      .map((origin) => origin.slice(0, -'.prototype'.length));
  }

  #origins(node: ts.Node): readonly string[] {
    const cached = this.#cache.get(node);
    if (cached) return cached;
    this.#cache.set(node, []);
    const origins = this.#resolve(node);
    this.#cache.set(node, origins);
    return origins;
  }

  #resolve(node: ts.Node): readonly string[] {
    if (
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return this.#origins(node.expression);
    if (
      ts.isObjectBindingPattern(node) &&
      ts.isVariableDeclaration(node.parent) &&
      node.parent.initializer
    )
      return this.#origins(node.parent.initializer);
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      return [...new Set([...this.#origins(node.left), ...this.#origins(node.right)])];
    if (ts.isConditionalExpression(node))
      return [...new Set([...this.#origins(node.whenTrue), ...this.#origins(node.whenFalse)])];
    if (ts.isIdentifier(node)) {
      const binding = this.checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (
        binding &&
        ts.isVariableDeclaration(binding) &&
        binding.initializer &&
        ts.isVariableDeclarationList(binding.parent) &&
        binding.parent.flags & ts.NodeFlags.Const
      )
        return this.#origins(binding.initializer);
      return this.checker.getNonNullableType(this.checker.getTypeAtLocation(node)).getSymbol()
        ?.name === 'LiteGraphHost'
        ? ['LiteGraph']
        : [];
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'getLiteGraph'
    ) {
      const file = this.checker
        .getResolvedSignature(node)
        ?.declaration?.getSourceFile()
        .fileName.replaceAll('\\', '/');
      return file?.includes('/frontend/comfyui/') ? ['LiteGraph'] : [];
    }
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return [];
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : '';
    if (
      key === 'LiteGraph' &&
      ts.isIdentifier(node.expression) &&
      ['globalThis', 'window'].includes(node.expression.text)
    ) {
      const declarations = this.checker.getSymbolAtLocation(node.expression)?.declarations;
      if (
        !declarations?.length ||
        declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile)
      )
        return ['LiteGraph'];
    }
    if (key !== 'prototype' && !classes.has(key)) return [];
    const owners = this.#origins(node.expression);
    if (key === 'prototype')
      return owners.filter((owner) => classes.has(owner)).map((owner) => owner + '.prototype');
    return owners.includes('LiteGraph') ? [key] : [];
  }
}
