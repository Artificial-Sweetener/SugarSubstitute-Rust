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

/**
 * Observe what the runtime bundle readers search the host's served bundle for. Each string or
 * pattern constant in a bundle reader names host source it depends on, except a constant made
 * only of the pack's own markers (its `sugarcubes-` classes, `data-sc-` attributes and custom
 * properties), which the pack defines itself and injects into the bundle it patches.
 */
import ts from 'typescript';
import productCssPrefixes from '../../tests/comfy_contract/support/product-css-prefixes.json' with { type: 'json' };

const BUNDLE_READERS = /Comfy(RuntimeModuleLoader|SlotOffsetSync)\.ts$/;
const OWN_MARKER = new RegExp(
  [
    String.raw`\.(?:sugarcubes|sc)-[\w-]+`,
    String.raw`\bdata-sc-[\w-]+`,
    ...productCssPrefixes.map((prefix) => prefix.replace(/[-]/g, '\\-') + String.raw`[\w-]*`),
  ].join('|'),
  'g',
);

/** True when a literal names nothing but the pack's own markers. */
export function ownMarkersOnly(text: string): boolean {
  const rest = text.replace(OWN_MARKER, '').replace(/[\s,[\]'"]/g, '');
  return rest.length === 0 && rest !== text;
}

export interface BundleDiscovery {
  node: ts.VariableDeclaration;
  literal: ts.StringLiteral | ts.RegularExpressionLiteral;
}

/** The constant a bundle reader searches the host bundle for, if this node declares one. */
export function bundleDiscovery(source: ts.SourceFile, node: ts.Node): BundleDiscovery | undefined {
  if (!BUNDLE_READERS.test(source.fileName) || !ts.isVariableDeclaration(node)) return undefined;
  const literal = node.initializer;
  if (!literal || !(ts.isRegularExpressionLiteral(literal) || ts.isStringLiteral(literal)))
    return undefined;
  return ts.isStringLiteral(literal) && ownMarkersOnly(literal.text)
    ? undefined
    : { node, literal };
}
