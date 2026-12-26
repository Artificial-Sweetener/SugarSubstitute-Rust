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
 * Observe every address of the pack's own routes the source names, including those the page
 * loads as a resource (an image, a link, a worker file) rather than requests. The request
 * tracker already reports the addresses requests are sent to; the rest are reported here so each
 * can be held to a route the backend registers.
 */
import ts from 'typescript';
import type { Touch } from './collector-touch.js';

/** The pack's own routes: `/sugarcubes` and everything below it. */
export const productRoute = /^\/(?:api\/)?sugarcubes(?:[/?#]|$)/;

/** A browser URL and the path supplied to Comfy's fetchApi name the same registration. */
export function registrationPath(path: string): string {
  return productRoute.test(path) ? path.replace(/^\/api\//, '/') : path;
}

/** Name the route a literal address reaches: each substitution as `{}`, without its query. */
export function productRouteReference(node: ts.Node): string | undefined {
  let text: string;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
  else if (ts.isTemplateExpression(node))
    text = node.head.text + node.templateSpans.map((span) => '{}' + span.literal.text).join('');
  else return undefined;
  return productRoute.test(text) ? registrationPath(text.split(/[?#]/, 1)[0] ?? text) : undefined;
}

/** Drop a reference the request tracker already reported at the same place. */
export function withoutRequestedReferences(results: readonly Touch[]): Touch[] {
  const at = (touch: Touch): string => `${touch.path}:${touch.line}:${touch.column ?? 0}`;
  const requested = new Set(
    results.filter((touch) => touch.kind === 'extension request path').map(at),
  );
  return results.filter(
    (touch) => touch.kind !== 'product route reference' || !requested.has(at(touch)),
  );
}
