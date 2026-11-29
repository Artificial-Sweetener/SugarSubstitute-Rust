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
/** Recognize untyped Comfy receivers, private fields, module endpoints and native presentation tokens. */
import { readFileSync } from 'node:fs';

const controlPatterns: Record<string, string> = JSON.parse(
  readFileSync(
    new URL('../../tests/comfy_contract/support/native-control-patterns.json', import.meta.url),
    'utf8',
  ),
);
const controlClasses = Object.entries(controlPatterns).map(
  ([kind, pattern]) => [kind, new RegExp(pattern, 'g')] as const,
);

// Native preview state and Vue internals are also read on dynamically typed host objects.
export const hostPrivateMembers = new Set([
  'imgs',
  'animatedImages',
  '_vnode',
  '__vueParentComponent',
  '__vue_app__',
  '$pinia',
  '_s',
  '__name',
  'subTree',
  'ssContent',
  'ssFallback',
]);

export const hostMember =
  /^(?:app(?:Ref|Record)?|comfyApp|litegraph|lgraphcanvas|lgraphnode|comfyAPI|graph|canvas|nodeType|nodeDef|nodeData|workflowStore|extensionManager|graphCanvas|promptQueue)$/i;
export const hostTypes =
  /^(?:Comfy(?:App(?:lication)?|Graph|Group|Node(?:Definition|Constructor)?|Widget|Input|Output|Link|Canvas|HostApi)|LiteGraphHost|LGraph(?:Canvas|Node)?)$/;
export const cssAtom =
  /(?:[#.](?:graph-canvas(?:-container|-panel)?(?![\w-])|lg-[\w-]+|p-[\w-]+|comfy[\w-]*|actionbar-container|minimap-main-container|workflow-tabs-container|litecontextmenu|litegraph)|\[data-(?:testid|node-id|pc-name|p-)[^\]\n]*\]|--(?:comfy|p-|litegraph)[\w-]*)/g;
export const hostLiteral =
  /^(?:\/scripts\/|\/api\/(?!sugarcubes)|\/(?:system_stats|prompt|queue|object_info|history|view|upload|api|userdata|settings|embeddings)(?:[/?]|$)|Comfy\.|LiteGraph\.)/;

/** Identify native dialog, graph layout and node landmarks in frontend string literals. */
export function* nativeDomLandmarks(value: string): Iterable<readonly [string, string]> {
  for (const [kind, pattern] of controlClasses)
    for (const part of value.matchAll(pattern)) yield [kind, part[0]];
  for (const landmark of value.matchAll(/(?<![\w-])graph-canvas-(?:container|panel)(?![\w-])/g))
    yield ['host graph container landmark', landmark[0]];
  for (const match of value.matchAll(
    /(?<![\w-])(widget-layout-field-label|node-inner-wrapper|node-collapse-button|advanced-inputs-button|subgraph-enter-button)(?![\w-])|(?<![\w-])(node-body-)[\w-]*/g,
  )) {
    const landmark = match[1] ?? match[2];
    if (landmark) yield ['host node landmark', landmark];
  }
  for (const landmark of value.matchAll(
    /(?<![\w-])(?:data-node-id|data-widgets-grid-node-id|lg-node-header)(?![\w-])/g,
  ))
    yield ['host node landmark', landmark[0]];
  if (value.includes('node-header-')) yield ['host node landmark', 'node-header-'];
  if (value === 'node-title' || /\[\s*data-testid\s*=\s*["']?node-title["']?\s*\]/.test(value))
    yield ['host node landmark', 'node-title'];
}

/** A single SugarCubes landmark is product-owned. Compound selectors can require native descendants or siblings. */
export function productDomLookup(value: string, byId: boolean): boolean {
  if (byId) return /^(?:sc-|sugarcubes-)/.test(value);
  return /^(?:[.#](?:sc-|sugarcubes-)[\w-]+|\[data-sc-[\w-]+(?:=(?:"[^"]*"|'[^']*'|[\w-]+))?\])$/.test(
    value,
  );
}
