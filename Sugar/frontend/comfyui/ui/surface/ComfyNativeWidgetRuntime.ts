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
/** Load Comfy's exact exported widget components independently of the active graph renderer. */
import { comfyRuntimeDiscovery } from './ComfyRuntimeDiscovery.js';
import { comfyVueComponent, matchesComfyVueComponent } from '../core/ComfyVueComponents.js';

import {
  NativeRendererCompatibilityError,
  discoverComfyFrontendModules,
  discoverReferencedModuleUrls,
} from './ComfyFrontendModuleGraph.js';
import { installedImporter, loadComfyVueRenderRuntime } from './ComfyRuntimeModuleLoader.js';
import type { ComfyVueRenderRuntime } from './ComfyRuntimeFunctions.js';
import type { UnknownRecord } from '../types/common.js';
import { isRecord } from '../types/common.js';

/** Retain installed component identities alongside Comfy's own Vue render primitives. */
export interface ComfyNativeWidgetRuntime extends ComfyVueRenderRuntime {
  components: ReadonlyMap<string, UnknownRecord>;
}

const names = [
  comfyVueComponent.widgetNumber,
  comfyVueComponent.widgetSelect,
  comfyVueComponent.widgetText,
  comfyVueComponent.widgetToggleSwitch,
] as const;
const moduleFlights = new WeakMap<
  ReturnType<typeof comfyRuntimeDiscovery>,
  Promise<ComfyNativeWidgetRuntime>
>();
const WIDGET_IMPORT =
  /(?<![\w$])([\w$]{1,96})=([\w$]{1,96})\(\(\)=>([\w$]{1,96})\(\(\)=>import\((["'`])(\.\/([\w]{1,96})-[\w-]{1,120}\.js)\4\),__vite__mapDeps\(\[/g;

/** Recover exactly one lazy declaration per role, with the same two loader functions. */
function widgetEntries(source: string, url: string) {
  const namesByRole = new Map<string, string>();
  const references = new Set(discoverReferencedModuleUrls(source, url));
  const factories = new Set<string>();
  const variables = new Set<string>();
  for (const row of source.matchAll(WIDGET_IMPORT)) {
    const [, local, wrapper, preload, , relative, name] = row;
    if (
      !local ||
      !wrapper ||
      !preload ||
      !name ||
      !relative ||
      !names.some((role) => role === name)
    )
      continue;
    const entry = new URL(relative, url).href;
    if (
      !references.has(entry) ||
      namesByRole.has(name) ||
      variables.has(local) ||
      wrapper === preload
    )
      throw new NativeRendererCompatibilityError('Ambiguous Comfy widget registry.');
    factories.add(wrapper + ':' + preload);
    variables.add(local);
    namesByRole.set(name, entry);
  }
  if (namesByRole.size !== names.length || factories.size !== 1)
    throw new NativeRendererCompatibilityError('Incomplete Comfy widget registry.');
  return namesByRole;
}

/** Verify both the model contract and which widget representation the installed control takes. */
function widgetExport(exports: UnknownRecord, name: string): UnknownRecord {
  const bindings = Object.getOwnPropertyDescriptors(exports);
  const component: unknown = bindings.default?.value;
  if (
    isRecord(component) &&
    matchesComfyVueComponent(component, name) &&
    typeof component.setup === 'function' &&
    isRecord(component.props) &&
    Object.hasOwn(component.props, 'modelValue') &&
    Array.isArray(component.emits) &&
    component.emits.includes('update:modelValue')
  ) {
    const fields = component.props;
    const stored = Object.hasOwn(fields, 'widgetId');
    if (
      stored === Object.hasOwn(fields, 'displayLabel') &&
      stored !== Object.hasOwn(fields, 'widget') &&
      Object.values(bindings).every(
        ({ value }) =>
          value === component || !isRecord(value) || !matchesComfyVueComponent(value, name),
      )
    )
      return component;
  }
  throw new NativeRendererCompatibilityError('Incompatible Comfy widget ' + name + '.');
}

/** Coalesce the four installed components across mounted fields, including failed acquisitions. */
export async function loadComfyNativeWidgetRuntime(
  document: Document,
): Promise<ComfyNativeWidgetRuntime> {
  const session = comfyRuntimeDiscovery(document);
  const known = moduleFlights.get(session);
  if (known) return await known;
  const pending = loadWidgetFamily(document, session);
  moduleFlights.set(session, pending);
  return await pending;
}

/** Validate the entire registry before importing any of its controls. */
async function loadWidgetFamily(
  document: Document,
  session: ReturnType<typeof comfyRuntimeDiscovery>,
): Promise<ComfyNativeWidgetRuntime> {
  const [runtime, discovery] = await Promise.all([
    loadComfyVueRenderRuntime(document),
    discoverComfyFrontendModules(
      document,
      [
        {
          key: 'widgets',
          matches: (module) => names.every((name) => module.source.includes(`./${name}-`)),
        },
      ],
      session.read,
    ),
  ]);
  const components = new Map<string, UnknownRecord>();
  const registry = discovery.modules.get('widgets');
  if (!registry)
    throw new NativeRendererCompatibilityError('Comfy native widget registry is unavailable.');

  const entries = widgetEntries(registry.source, registry.url);
  const load = installedImporter(document, session.read, { url: registry.url, entries });
  let stored: boolean | undefined;
  for (const name of names) {
    const url = entries.get(name);
    if (!url) throw new NativeRendererCompatibilityError('Missing Comfy widget ' + name + '.');
    const component = widgetExport(await load(url), name);
    const usesId = isRecord(component.props) && Object.hasOwn(component.props, 'widgetId');
    if (stored !== undefined && stored !== usesId)
      throw new NativeRendererCompatibilityError('Mixed Comfy widget contracts.');
    stored = usesId;
    components.set(name, component);
  }
  return { ...runtime, components };
}
