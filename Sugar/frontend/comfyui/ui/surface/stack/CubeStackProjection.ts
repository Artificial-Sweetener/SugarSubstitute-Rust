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
/** Project rail rows from the mounted masonry inventory and canonical graph permissions. */
import { isComfyNodeBypassed } from '../../graph/ComfyNodeExecutionMode.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { requireCubeIdentity } from '../../cube/node/ComfyCubeNodeFactory.js';
import {
  resolveCubeIdentityPresentation,
  type CubeIdentitySource,
} from '../../cube/CubeIdentityPresentation.js';
import type { UnknownRecord } from '../../types/common.js';
import type { WorkflowMasonrySection } from '../masonry/WorkflowMasonryProjection.js';
import { cubeStackRowIdentity } from './CubeStackRowIdentity.js';
import type { CubeStackNavigationRow } from './CubeStackView.js';

/** Present compact stack identity in the masonry's stack order, with full tooltips. */
export function projectCubeStackRows(
  sections: readonly WorkflowMasonrySection[],
  selectedId: string | null,
  resolveSource: (metadata: UnknownRecord) => CubeIdentitySource | null,
  available: boolean,
): readonly CubeStackNavigationRow[] {
  return sections.flatMap((section) => {
    const node = section.cube;
    if (!node) return [];
    const metadata = requireCubeIdentity(node);
    const id = typeof metadata.instance_id === 'string' ? metadata.instance_id.trim() : '';
    if (!id) throw new Error('Mounted Cube stack section has no stable instance identity.');
    const identity = resolveCubeIdentityPresentation({
      metadata,
      instanceTitle: node.title ?? '',
      fallbackDefinitionTitle: nativeNodeSubgraph(node).name,
      fallbackSource: resolveSource(metadata),
    });
    return [
      {
        ...cubeStackRowIdentity(identity, metadata.cube_id),
        id,
        bypassed: isComfyNodeBypassed(node),
        selected: id === selectedId,
        reorderable: available,
      },
    ];
  });
}
