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
 * Collect the observations that hold the boundary closed but name no host dependency of their
 * own: host access that hides what it reaches, the workers the pack starts, the addresses of its
 * own routes, and the modules that bind an owner of reviewed host contact.
 */
import ts from 'typescript';
import { erasedHostAccess } from './erased-host-access.js';
import { ownerImports } from './owner-imports.js';
import { productRouteReference } from './product-routes.js';
import { workerObservations } from './worker-entries.js';

export interface BoundaryObservation {
  node: ts.Node;
  kind: string;
  assumption: string;
}

/** Observe one node; `checkedWorkers` keeps an entry's top level from being reported twice. */
export function boundaryObservations(
  program: ts.Program,
  checker: ts.TypeChecker,
  node: ts.Node,
  checkedWorkers: Set<string>,
): BoundaryObservation[] {
  const found: BoundaryObservation[] = ts.isNewExpression(node)
    ? workerObservations(program, checker, node, checkedWorkers)
    : [];
  const reference = productRouteReference(node);
  if (reference) found.push({ node, kind: 'product route reference', assumption: reference });
  for (const owner of ownerImports(checker, node))
    found.push({ node, kind: 'owner import', assumption: owner });
  const erased = erasedHostAccess(checker, node);
  if (erased) found.push({ node, ...erased });
  return found;
}
