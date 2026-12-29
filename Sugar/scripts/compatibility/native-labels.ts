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
/** Trace native literals and typed references back to their declaring compatibility interface. */
import ts from 'typescript';
import { relative, resolve } from 'node:path';
import { exactNativeLandmark } from './frontend-host-signatures.js';

const labels = [
  { path: '/frontend/comfyui/ui/core/ComfyNodeCardLandmarks.ts', kind: 'native selector consumer' },
  { path: '/frontend/comfyui/ui/core/ComfyGraphContainer.ts', kind: 'native selector consumer' },
  { path: '/frontend/comfyui/ui/core/ComfyStyleProperties.ts', kind: 'native CSS consumer' },
  {
    path: '/frontend/comfyui/ui/surface/ComfyRuntimeFunctions.ts',
    kind: 'native function consumer',
  },
  { path: '/frontend/comfyui/ui/core/ComfyVueComponents.ts', kind: 'native component consumer' },
] as const;

export class NativeLabels {
  readonly #keys = new Set<string>();
  readonly #components = new Set<string>();
  readonly #selectors = new Set<ts.PropertyAssignment>();
  readonly #shorthandSelectors = new Map<ts.ShorthandPropertyAssignment, ts.VariableDeclaration>();

  /** Index declarations once so ordinary member reads need no extra type lookup. */
  constructor(program: ts.Program, authored: ReadonlySet<string>) {
    const checker = program.getTypeChecker();
    for (const source of program.getSourceFiles()) {
      const owner = labels.find((label) =>
        resolve(source.fileName).replaceAll('\\', '/').endsWith(label.path),
      );
      if (!owner && !authored.has(relative(process.cwd(), source.fileName).replaceAll('\\', '/')))
        continue;
      const visit = (node: ts.Node): void => {
        if (ts.isShorthandPropertyAssignment(node)) {
          let binding = checker.getShorthandAssignmentValueSymbol(node);
          if (binding && binding.flags & ts.SymbolFlags.Alias)
            binding = checker.getAliasedSymbol(binding);
          const declaration = binding?.valueDeclaration;
          if (
            declaration &&
            ts.isVariableDeclaration(declaration) &&
            ts.isVariableDeclarationList(declaration.parent) &&
            declaration.parent.flags & ts.NodeFlags.Const &&
            declaration.initializer &&
            ts.isStringLiteralLike(declaration.initializer) &&
            exactNativeLandmark(declaration.initializer.text)
          ) {
            this.#shorthandSelectors.set(node, declaration);
            this.#keys.add(node.name.text);
          }
        }
        if (
          ts.isPropertyAssignment(node) &&
          ts.isIdentifier(node.name) &&
          ts.isStringLiteralLike(node.initializer) &&
          exactNativeLandmark(node.initializer.text)
        ) {
          this.#selectors.add(node);
          this.#keys.add(node.name.text);
        }
        if (
          owner &&
          ts.isPropertyAssignment(node) &&
          ts.isIdentifier(node.name) &&
          (owner.kind === 'native selector consumer' || ts.isStringLiteral(node.initializer))
        ) {
          this.#keys.add(node.name.text);
          if (owner.kind === 'native component consumer' && ts.isStringLiteral(node.initializer))
            this.#components.add(node.initializer.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }

  /** Only an access resolved to the declaring object is a delegated native dependency. */
  member(checker: ts.TypeChecker, receiver: ts.Node, key: string) {
    if (!this.#keys.has(key)) return;
    const symbol = checker.getTypeAtLocation(receiver).getProperty(key);
    if (!symbol) return;
    const property = symbol.valueDeclaration ?? symbol.declarations?.[0];
    if (property && ts.isShorthandPropertyAssignment(property)) {
      const declaration = this.#shorthandSelectors.get(property);
      const type = checker.getTypeOfSymbolAtLocation(symbol, receiver);
      if (declaration && type.isStringLiteral())
        return { kind: 'native selector consumer' as const, value: type.value, declaration };
    }
    if (!property || !ts.isPropertyAssignment(property)) return;
    const file = resolve(property.getSourceFile().fileName).replaceAll('\\', '/');
    const owner = labels.find((label) => file.endsWith(label.path));
    const kind =
      owner?.kind ?? (this.#selectors.has(property) ? 'native selector consumer' : undefined);
    if (!kind) return;
    const type = checker.getTypeOfSymbolAtLocation(symbol, receiver);
    if (type.isStringLiteral()) return { kind, value: type.value, declaration: property };
  }

  /** Match widget literals, including field selectors, and the established native tree labels. */
  componentLiterals(text: string): Set<string> {
    const names = new Set<string>();
    if (/^Widget[A-Z][a-zA-Z0-9]*$/.test(text)) names.add(text);
    for (const match of text.matchAll(/\bdata-sc-style-widget\s*\^?=\s*["'](Widget[A-Z]\w*)["']/g))
      if (match[1]) names.add(match[1]);
    // These spellings are also used as ordinary UI text and as a LiteGraph constructor.
    if (this.#components.has(text) && !['Select', 'AutoComplete', 'LGraphNode'].includes(text))
      names.add(text);
    return names;
  }

  /** Resolve the declaration supplying a selector through imports and local const aliases. */
  selectorDeclaration(
    checker: ts.TypeChecker,
    argument: ts.Expression,
    seen = new Set<ts.Symbol>(),
  ): ts.VariableDeclaration | ts.PropertyAssignment | undefined {
    if (ts.isPropertyAccessExpression(argument) || ts.isElementAccessExpression(argument)) {
      const key = ts.isPropertyAccessExpression(argument)
        ? argument.name.text
        : checker.getTypeAtLocation(argument.argumentExpression);
      const name = typeof key === 'string' ? key : key.isStringLiteral() ? key.value : undefined;
      const member = name && this.member(checker, argument.expression, name);
      if (member && member.kind === 'native selector consumer') return member.declaration;
    }
    if (!ts.isIdentifier(argument) && !ts.isPropertyAccessExpression(argument)) return;
    let symbol = checker.getSymbolAtLocation(ts.isIdentifier(argument) ? argument : argument.name);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    if (!symbol || seen.has(symbol)) return;
    seen.add(symbol);
    const declaration = symbol.valueDeclaration;
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      ts.isObjectBindingPattern(declaration.parent)
    ) {
      const key = declaration.propertyName ?? declaration.name;
      if (ts.isIdentifier(key) || ts.isStringLiteral(key)) {
        const member = this.member(checker, declaration.parent, key.text);
        if (member?.kind === 'native selector consumer') return member.declaration;
      }
    }
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer
    )
      return;
    const initializer = declaration.initializer;
    if (ts.isStringLiteralLike(initializer) || ts.isTemplateExpression(initializer))
      return declaration;
    return this.selectorDeclaration(checker, initializer, seen);
  }
}

/** A literal used as a Vue-tree or PrimeVue lookup always identifies a native component. */
export function componentLookup(
  fn: ts.SignatureDeclaration | ts.JSDocSignature | undefined,
): boolean {
  if (!fn || !ts.isFunctionDeclaration(fn)) return false;
  const path = fn.getSourceFile().fileName.replaceAll('\\', '/');
  return (
    (path.endsWith('/surface/ComfyVueTree.ts') &&
      ['findVueComponent', 'findVueComponents'].includes(fn.name?.text ?? '')) ||
    (path.endsWith('/surface/ComfyRuntimeModuleLoader.ts') &&
      fn.name?.text === 'loadComfyPrimeVueComponent')
  );
}

/** Identify private bundle spellings and lookups by a callable's retained name. */
export function retainedFunctionName(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  if (
    ts.isStringLiteralLike(node) &&
    ['extractVueNodeData', 'requestSlotLayoutSyncForAllNodes', 'showNodeOptions'].includes(
      node.text,
    )
  )
    return node.text;
  if (!ts.isIdentifier(node) && !ts.isStringLiteralLike(node)) return;
  const parent = node.parent;
  let isLookup = false;
  if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
    isLookup = parent
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/surface/ComfyRuntimeFunctions.ts');
  } else if (
    ts.isCallExpression(parent) &&
    parent.arguments[1] === node &&
    ts.isIdentifier(parent.expression)
  ) {
    isLookup =
      /^(?:findNamedFunction|resolveNamedFunction)$/.test(parent.expression.text) &&
      /^(?:vueModule|nodeDataModule|slotLayoutModule)$/.test(parent.arguments[0]?.getText() ?? '');
  } else if (
    ts.isBinaryExpression(parent) &&
    [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(
      parent.operatorToken.kind,
    )
  ) {
    const other = parent.left === node ? parent.right : parent.left;
    if (ts.isPropertyAccessExpression(other) && other.name.text === 'name') {
      const candidate = checker.getNonNullableType(checker.getTypeAtLocation(other.expression));
      isLookup =
        candidate.getCallSignatures().length > 0 || candidate.getSymbol()?.name === 'Function';
    }
  }
  if (!isLookup) return;
  const type = checker.getTypeAtLocation(node);
  if (type.isStringLiteral() && ['render', 'h', 'defineComponent'].includes(type.value))
    return type.value;
}

/** Find retained native layout symbols in checks and rewrites of the installed GraphView source. */
export function projectedLayoutSymbols(node: ts.Node): string[] {
  if (
    !ts.isStringLiteralLike(node) &&
    !ts.isRegularExpressionLiteral(node) &&
    !ts.isTemplateHead(node) &&
    !ts.isTemplateMiddle(node) &&
    !ts.isTemplateTail(node)
  )
    return [];
  return [
    ...node.text.matchAll(/(?<![\w$])(?:useNodeLayout|getNodeLayoutRef|cleanupNodeRef)(?![\w$])/g),
  ].map((match) => match[0]);
}
