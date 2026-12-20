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

  /** Separate the mutable LiteGraph registry from injected Sugar node-building services. */
  registryMember(receiver: ts.Node, key: string): string | undefined {
    if (key === 'active_canvas' && this.#origins(receiver).includes('LGraphCanvas'))
      return 'host active viewport singleton';
    const definition = key === 'unregisterNodeType';
    if (!definition && key !== 'createNode') return undefined;
    const type = this.checker.getNonNullableType(this.checker.getTypeAtLocation(receiver));
    const owner = definition
      ? '/cube/graph/NativeCubeDefinitionRegistry.ts'
      : '/graph/ComfyNodeFactoryHost.ts';
    const declared = type
      .getProperty(key)
      ?.declarations?.some((declaration) =>
        declaration.getSourceFile().fileName.replaceAll('\\', '/').endsWith(owner),
      );
    if (!declared && !this.#origins(receiver).includes('LiteGraph')) return undefined;
    return definition ? 'host type removal' : 'host node factory';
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
      if (this.#global(node, 'globalThis') || this.#global(node, 'window'))
        return ['browser global'];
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
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      this.#global(node.expression.expression, 'Reflect') &&
      node.expression.name.text === 'get' &&
      node.arguments[0] &&
      node.arguments[1] &&
      ts.isStringLiteralLike(node.arguments[1]) &&
      node.arguments[1].text === 'LiteGraph' &&
      (this.#global(node.arguments[0], 'globalThis') || this.#global(node.arguments[0], 'window'))
    )
      return ['LiteGraph'];
    if (ts.isCallExpression(node)) {
      // A constructor reader can live in another module. Resolve its declaration, not its name.
      const declaration = this.checker.getResolvedSignature(node)?.declaration;
      if (declaration && ts.isFunctionDeclaration(declaration)) {
        const statements = declaration.body?.statements;
        const only = statements?.length === 1 ? statements[0] : undefined;
        const value = only && ts.isReturnStatement(only) ? only.expression : undefined;
        if (value && ts.isPropertyAccessExpression(value) && classes.has(value.name.text))
          return this.#origins(value);
      }
    }
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return [];
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : '';
    if (
      key === 'LiteGraph' &&
      (this.#global(node.expression, 'globalThis') || this.#global(node.expression, 'window'))
    )
      return ['LiteGraph'];
    if (key === 'LGraphCanvas') {
      const symbol = this.checker
        .getNonNullableType(this.checker.getTypeAtLocation(node.expression))
        .getSymbol();
      if (
        this.#origins(node.expression).includes('browser global') ||
        (symbol?.name === 'Window' &&
          symbol.declarations?.some((decl) => decl.getSourceFile().hasNoDefaultLib))
      )
        return [key];
    }
    if (key !== 'prototype' && !classes.has(key)) return [];
    const owners = this.#origins(node.expression);
    if (key === 'prototype')
      return owners.filter((owner) => classes.has(owner)).map((owner) => owner + '.prototype');
    return owners.includes('LiteGraph') ? [key] : [];
  }
  #global(node: ts.Node, name: string): boolean {
    if (!ts.isIdentifier(node) || node.text !== name) return false;
    const declarations = this.checker.getSymbolAtLocation(node)?.declarations;
    return (
      !declarations?.length ||
      declarations.every((entry) => entry.getSourceFile().isDeclarationFile)
    );
  }
}
