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
/** Trace native client request paths back through authored helper calls and literal templates. */
import ts from 'typescript';

interface RouteSource {
  node: ts.Expression;
  path: string;
}

type Implementation = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };

/** Resolve the effective RequestInit method in property assignment order. */
function nativeRequestMethod(options: ts.Expression | undefined, inherited = 'GET'): string {
  if (!options) return inherited;
  if (ts.isParenthesizedExpression(options))
    return nativeRequestMethod(options.expression, inherited);
  if (ts.isConditionalExpression(options)) {
    const left = nativeRequestMethod(options.whenTrue, inherited);
    const right = nativeRequestMethod(options.whenFalse, inherited);
    return left === right ? left : '*';
  }
  if (!ts.isObjectLiteralExpression(options)) return '*';
  let method = inherited;
  for (const property of options.properties) {
    if (ts.isSpreadAssignment(property)) {
      method = nativeRequestMethod(property.expression, method);
    } else if (ts.isComputedPropertyName(property.name)) {
      method = '*';
    } else if (
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === 'method'
    ) {
      method =
        ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.initializer)
          ? property.initializer.text.toUpperCase()
          : '*';
    }
  }
  return method;
}

/** Resolve only values passed to a native request, retaining opaque routing as a separate finding. */
export class HostRequestRoutes {
  readonly #sources: Set<ts.SourceFile>;
  #calls: Map<ts.SignatureDeclaration, ts.CallExpression[]> | undefined;
  constructor(
    private readonly checker: ts.TypeChecker,
    sources: Iterable<ts.SourceFile>,
  ) {
    this.#sources = new Set(sources);
  }

  /** The declared binding distinguishes a private transport from a same-named field on another class. */
  #binding(expression: ts.Expression): ts.Declaration | undefined {
    const token = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
    return this.checker.getSymbolAtLocation(token)?.valueDeclaration;
  }

  /** Index direct calls and injected callback calls once for the authored program. */
  #indexCalls(): Map<ts.SignatureDeclaration, ts.CallExpression[]> {
    const calls = new Map<ts.SignatureDeclaration, ts.CallExpression[]>();
    const uses = new Map<ts.Declaration, ts.CallExpression[]>();
    const aliases = new Map<ts.Declaration, Set<ts.Declaration>>();
    const callbacks: [ts.SignatureDeclaration, ts.ParameterDeclaration][] = [];
    const link = (from: ts.Declaration | undefined, to: ts.Declaration | undefined): void => {
      if (!from || !to) return;
      const targets = aliases.get(from) ?? new Set<ts.Declaration>();
      targets.add(to);
      aliases.set(from, targets);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const target = this.checker.getResolvedSignature(node)?.declaration;
        if (ts.isCallExpression(node)) {
          const bound = this.#binding(node.expression);
          if (bound) {
            const invocations = uses.get(bound) ?? [];
            invocations.push(node);
            uses.set(bound, invocations);
          }
          if (target && this.#sources.has(target.getSourceFile()) && !ts.isJSDocSignature(target)) {
            const invocations = calls.get(target) ?? [];
            invocations.push(node);
            calls.set(target, invocations);
          }
        }
        if (target && !ts.isJSDocSignature(target) && this.#sources.has(target.getSourceFile())) {
          node.arguments?.forEach((arg, index) => {
            const param = target.parameters[index];
            if (!param) return;
            if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
              callbacks.push([arg, param]);
            else link(this.#binding(arg), param);
          });
        }
      } else if (ts.isParameter(node) && node.initializer && ts.isArrowFunction(node.initializer)) {
        callbacks.push([node.initializer, node]);
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ) {
        link(this.#binding(node.right), this.#binding(node.left));
      } else if (ts.isVariableDeclaration(node) && node.initializer) {
        link(this.#binding(node.initializer), node);
      }
      ts.forEachChild(node, visit);
    };
    for (const source of this.#sources) visit(source);
    for (const [callback, start] of callbacks) {
      const invocations = new Set(calls.get(callback));
      const reached = new Set<ts.Declaration>([start]);
      for (const binding of reached) {
        for (const call of uses.get(binding) ?? []) invocations.add(call);
        for (const alias of aliases.get(binding) ?? []) reached.add(alias);
      }
      calls.set(callback, [...invocations]);
    }
    return calls;
  }

  #callers(declaration: ts.SignatureDeclaration): readonly ts.CallExpression[] {
    this.#calls ??= this.#indexCalls();
    return this.#calls.get(declaration) ?? [];
  }

  /** Keep a forwarded request's URL paired with the options supplied by the very same caller. */
  requests(
    path: ts.Expression,
    options?: ts.Expression,
    seen = new Set<ts.CallExpression>(),
  ): (RouteSource & { method: string })[] {
    const producer = this.#binding(path);
    const init = options && this.#binding(options);
    if (
      producer &&
      init &&
      ts.isParameter(producer) &&
      ts.isParameter(init) &&
      producer.parent === init.parent &&
      ts.isFunctionLike(producer.parent)
    ) {
      const params = producer.parent.parameters;
      const calls = this.#callers(producer.parent);
      if (calls.length)
        return calls.flatMap((call) => {
          const address = call.arguments[params.indexOf(producer)] ?? producer.initializer;
          const settings = call.arguments[params.indexOf(init)] ?? init.initializer;
          if (!address || seen.has(call)) return [{ node: path, path: '', method: '*' }];
          return this.requests(address, settings, new Set(seen).add(call));
        });
    }
    const method = nativeRequestMethod(options);
    return this.resolve(path).map((origin) => ({ ...origin, method }));
  }

  /** Retain each conditional/overload alternative and its producer, without executing host code. */
  resolve(
    expression: ts.Expression,
    seen: ReadonlySet<ts.Node> = new Set(),
    bindings: ReadonlyMap<ts.ParameterDeclaration, ts.Expression> = new Map(),
  ): RouteSource[] {
    const unresolved = [{ node: expression, path: '' }];
    if (seen.has(expression) || !this.#sources.has(expression.getSourceFile())) return unresolved;
    const next = new Set(seen).add(expression);
    const follow = (node: ts.Expression) => this.resolve(node, next, bindings);
    if (ts.isStringLiteralLike(expression)) return [{ node: expression, path: expression.text }];
    if (ts.isConditionalExpression(expression))
      return [...follow(expression.whenTrue), ...follow(expression.whenFalse)];
    if (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression) ||
      ts.isNonNullExpression(expression)
    )
      return follow(expression.expression);
    if (
      ts.isBinaryExpression(expression) &&
      expression.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const prefixes = follow(expression.left);
      const suffixes = follow(expression.right);
      return prefixes.flatMap(({ path }) =>
        path
          ? suffixes.map((suffix) => ({
              node: expression,
              path: path + (suffix.path || '{}'),
            }))
          : unresolved,
      );
    }
    if (ts.isTemplateExpression(expression)) {
      let paths = [expression.head.text];
      for (const span of expression.templateSpans) {
        const type = this.checker.getTypeAtLocation(span.expression);
        const values =
          type.isStringLiteral() || type.isNumberLiteral()
            ? [String(type.value)]
            : paths.some((path) => !path)
              ? follow(span.expression).map((origin) => origin.path)
              : [];
        paths = [
          ...new Set(
            paths.flatMap((prefix) =>
              (values.length ? values : ['{}']).map((value) =>
                (!prefix && !value) || prefix === '{}' ? '{}' : prefix + value + span.literal.text,
              ),
            ),
          ),
        ];
      }
      return paths.map((path) => ({ node: expression, path }));
    }
    if (ts.isCallExpression(expression)) {
      const signature = this.checker.getResolvedSignature(expression)?.declaration;
      if (
        !signature ||
        !this.#sources.has(signature.getSourceFile()) ||
        !ts.isFunctionLike(signature) ||
        !('body' in signature) ||
        !signature.body
      )
        return unresolved;
      const body = (signature as Implementation).body;
      const actuals = new Map(bindings);
      signature.parameters.forEach((param, index) => {
        const actual = expression.arguments[index] ?? param.initializer;
        if (actual) actuals.set(param, actual);
      });
      const returned = (value: ts.Expression) => this.resolve(value, next, actuals);
      if (!ts.isBlock(body)) return returned(body);
      const result: RouteSource[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isReturnStatement(node) && node.expression)
          result.push(...returned(node.expression));
        else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
      };
      visit(body);
      return result.length ? result : unresolved;
    }
    if (!ts.isIdentifier(expression) && !ts.isPropertyAccessExpression(expression))
      return unresolved;
    const token = ts.isIdentifier(expression) ? expression : expression.name;
    let symbol = this.checker.getSymbolAtLocation(token);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias)
      symbol = this.checker.getAliasedSymbol(symbol);
    const decl = symbol?.valueDeclaration;
    if (!decl || !this.#sources.has(decl.getSourceFile())) return unresolved;
    if (
      ts.isVariableDeclaration(decl) &&
      ts.isVariableDeclarationList(decl.parent) &&
      decl.parent.flags & ts.NodeFlags.Const &&
      decl.initializer
    )
      return follow(decl.initializer);
    if (ts.isPropertyAssignment(decl)) return follow(decl.initializer);
    if (ts.isParameter(decl) && ts.isFunctionLike(decl.parent)) {
      const bound = bindings.get(decl);
      if (bound) return follow(bound);
      const index = decl.parent.parameters.indexOf(decl);
      const callers = this.#callers(decl.parent);
      if (!callers.length) return unresolved;
      return callers.flatMap((call) => {
        const argument = call.arguments[index] ?? decl.initializer;
        return argument ? follow(argument) : unresolved;
      });
    }
    return unresolved;
  }
}
