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
import { resolve } from 'node:path';

const labels = [
  { path: '/frontend/comfyui/ui/core/ComfyGraphContainer.ts', kind: 'native selector consumer' },
  { path: '/frontend/comfyui/ui/core/ComfyStyleProperties.ts', kind: 'native CSS consumer' },
  { path: '/frontend/comfyui/ui/core/ComfyVueComponents.ts', kind: 'native component consumer' },
] as const;

export class NativeLabels {
  readonly #keys = new Set<string>();
  readonly #components = new Set<string>();

  /** Index declarations once so ordinary member reads need no extra type lookup. */
  constructor(program: ts.Program) {
    for (const source of program.getSourceFiles()) {
      const owner = labels.find((label) =>
        resolve(source.fileName).replaceAll('\\', '/').endsWith(label.path),
      );
      if (!owner) continue;
      const visit = (node: ts.Node): void => {
        if (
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
    if (!property || !ts.isPropertyAssignment(property)) return;
    const file = resolve(property.getSourceFile().fileName).replaceAll('\\', '/');
    const owner = labels.find((label) => file.endsWith(label.path));
    if (!owner) return;
    const type = checker.getTypeOfSymbolAtLocation(symbol, receiver);
    if (type.isStringLiteral())
      return { kind: owner.kind, value: type.value, declaration: property };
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
