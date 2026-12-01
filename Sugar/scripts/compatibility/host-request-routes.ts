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
import { RequestMethods, type RequestArguments } from './request-method.js';

interface RouteSource {
  node: ts.Expression;
  path: string;
}

type Implementation = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };

/** Collect returns of this function, excluding nested callbacks. */
function returnValues(body: ts.ConciseBody): ts.Expression[] {
  if (!ts.isBlock(body)) return [body];
  const values: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression) values.push(node.expression);
    else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return values;
}

/** Resolve only values passed to a native request, retaining opaque routing as a separate finding. */
export class HostRequestRoutes {
  readonly #sources: Set<ts.SourceFile>;
  readonly #methods: RequestMethods;
  #calls: Map<ts.SignatureDeclaration, ts.CallExpression[]> | undefined;
  constructor(
    private readonly checker: ts.TypeChecker,
    sources: Iterable<ts.SourceFile>,
  ) {
    this.#sources = new Set(sources);
    this.#methods = new RequestMethods(checker, (fn) => this.#callers(fn));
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
    const callbacks: [ts.SignatureDeclaration, ts.Declaration][] = [];
    const implementations: [ts.SignatureDeclaration, ts.SignatureDeclaration][] = [];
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
        if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
          callbacks.push([node.initializer, node]);
        else link(this.#binding(node.initializer), node);
      } else if (
        ts.isMethodDeclaration(node) &&
        ts.isObjectLiteralExpression(node.parent) &&
        ts.isIdentifier(node.name)
      ) {
        const contract = this.checker
          .getContextualType(node.parent)
          ?.getNonNullableType()
          .getProperty(node.name.text);
        for (const declaration of contract?.declarations ?? [])
          if (ts.isMethodSignature(declaration)) implementations.push([node, declaration]);
      }
      ts.forEachChild(node, visit);
    };
    for (const source of this.#sources) visit(source);
    for (const [implementation, signature] of implementations)
      calls.set(implementation, [
        ...(calls.get(implementation) ?? []),
        ...(calls.get(signature) ?? []),
      ]);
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

  /** Follow a spread request tuple to its literal address and options without evaluating the producer. */
  #requestTuples(
    node: ts.Expression,
    bindings: RequestArguments,
    seen = new Set<ts.Node>(),
  ): { items?: readonly ts.Expression[]; bindings: RequestArguments }[] {
    if (seen.has(node) || !this.#sources.has(node.getSourceFile())) return [{ bindings }];
    const next = new Set(seen).add(node);
    if (ts.isArrayLiteralExpression(node)) return [{ items: node.elements, bindings }];
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      return this.#requestTuples(node.expression, bindings, next);
    if (ts.isConditionalExpression(node))
      return [node.whenTrue, node.whenFalse].flatMap((branch) =>
        this.#requestTuples(branch, bindings, next),
      );
    if (ts.isIdentifier(node)) {
      const decl = this.#binding(node);
      if (decl && ts.isParameter(decl) && bindings.has(decl)) {
        const actual = bindings.get(decl);
        return actual ? this.#requestTuples(actual, bindings, next) : [{ bindings }];
      }
      if (
        decl &&
        ts.isVariableDeclaration(decl) &&
        ts.isVariableDeclarationList(decl.parent) &&
        decl.parent.flags & ts.NodeFlags.Const &&
        decl.initializer
      )
        return this.#requestTuples(decl.initializer, bindings, next);
    }
    if (ts.isCallExpression(node)) {
      const fn = this.checker.getResolvedSignature(node)?.declaration;
      if (
        fn &&
        this.#sources.has(fn.getSourceFile()) &&
        ts.isFunctionLike(fn) &&
        'body' in fn &&
        fn.body
      )
        return returnValues((fn as Implementation).body).flatMap((value) =>
          this.#requestTuples(value, this.#methods.arguments(fn, node.arguments, bindings), next),
        );
    }
    return [{ bindings }];
  }

  /** The upload helper forwards both path and RequestInit together, including through injected transports. */
  #arguments(
    fn: ts.SignatureDeclaration,
    call: ts.CallExpression,
    bindings: RequestArguments,
  ): RequestArguments[] {
    const spread = call.arguments[0];
    if (call.arguments.length === 1 && spread && ts.isSpreadElement(spread)) {
      return this.#requestTuples(spread.expression, bindings).map((tuple) =>
        this.#methods.arguments(fn, tuple.items ?? fn.parameters.map(() => spread), tuple.bindings),
      );
    }
    return [this.#methods.arguments(fn, call.arguments, bindings)];
  }

  /** Keep a forwarded request's URL paired with the options supplied by the very same caller. */
  requests(
    path: ts.Expression,
    options?: ts.Expression,
    bindings: RequestArguments = new Map(),
  ): (RouteSource & { method: string })[] {
    if (ts.isSpreadElement(path))
      return this.#requestTuples(path.expression, bindings).flatMap(
        ({ items, bindings: actuals }) => {
          const first = items?.[0];
          return first && !ts.isSpreadElement(first)
            ? this.requests(first, items?.[1], actuals)
            : [{ node: path, path: '', method: '*' }];
        },
      );
    return this.#resolve(path, new Set(), bindings).flatMap(({ node, path, bindings }) =>
      this.#methods.methods(options, bindings).map((method) => ({ node, path, method })),
    );
  }

  /** Retain each conditional/overload alternative and its producer, without executing host code. */
  #resolve(
    expression: ts.Expression,
    seen: ReadonlySet<ts.Node> = new Set(),
    bindings: RequestArguments = new Map(),
  ): (RouteSource & { bindings: RequestArguments })[] {
    const unresolved = [{ node: expression, bindings, path: '' }];
    if (seen.has(expression) || !this.#sources.has(expression.getSourceFile())) return unresolved;
    const next = new Set(seen).add(expression);
    const follow = (node: ts.Expression) => this.#resolve(node, next, bindings);
    if (ts.isStringLiteralLike(expression))
      return [{ node: expression, bindings, path: expression.text }];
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
      return prefixes.flatMap((prefix) =>
        prefix.path
          ? this.#resolve(expression.right, next, prefix.bindings).map((suffix) => ({
              node: expression,
              path: prefix.path + (suffix.path || '{}'),
              bindings: suffix.bindings,
            }))
          : unresolved,
      );
    }
    if (ts.isTemplateExpression(expression)) {
      let paths = [{ node: expression, path: expression.head.text, bindings }];
      for (const span of expression.templateSpans) {
        const type = this.checker.getTypeAtLocation(span.expression);
        paths = paths.flatMap((prefix) => {
          const values =
            type.isStringLiteral() || type.isNumberLiteral()
              ? [{ path: String(type.value), bindings: prefix.bindings }]
              : prefix.path
                ? [{ path: '{}', bindings: prefix.bindings }]
                : this.#resolve(span.expression, next, prefix.bindings);
          return values.map((suffix) => ({
            node: expression,
            path:
              (!prefix.path && !suffix.path) || prefix.path === '{}'
                ? '{}'
                : prefix.path + suffix.path + span.literal.text,
            bindings: suffix.bindings,
          }));
        });
      }
      return paths;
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
      const result = this.#arguments(signature, expression, bindings).flatMap((actuals) =>
        returnValues(body).flatMap((value) => this.#resolve(value, next, actuals)),
      );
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
      if (bindings.has(decl)) {
        const bound = bindings.get(decl);
        return bound ? follow(bound) : unresolved;
      }
      const fn = decl.parent;
      const callers = this.#callers(fn);
      if (!callers.length) return unresolved;
      return callers
        .flatMap((call) => this.#arguments(fn, call, bindings))
        .flatMap((actuals) => {
          const argument = actuals.get(decl);
          return argument ? this.#resolve(argument, next, actuals) : unresolved;
        });
    }
    return unresolved;
  }
}
