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
/** Read the component instance, props and reactive field bindings from Comfy's mounted Vue tree. */
import { isRecord, type UnknownRecord } from '../types/common.js';

interface MountedVuePropsSource extends UnknownRecord {
  props?: unknown;
}

export interface ComfyMountedVNode extends MountedVuePropsSource {
  component?: unknown;
}

export interface ComfyMountedInstance extends MountedVuePropsSource {
  emit?: unknown;
  proxy?: unknown;
  appContext?: unknown;
}

export interface ComfyMountedProps extends UnknownRecord {
  nodeData?: unknown;
  widget?: unknown;
  widgetId?: unknown;
}

interface ComfyMountedProxy extends UnknownRecord {
  $watch?: unknown;
}

/** Return the second native read on success. Tree walkers use null to skip a missing edge. */
export function mountedVueComponent(node: ComfyMountedVNode): ComfyMountedInstance;
/** Report a missing component as null for tree walkers. */
export function mountedVueComponent(
  node: ComfyMountedVNode,
  missing: null,
): ComfyMountedInstance | null;
/** Validate with the first read and return the second. */
export function mountedVueComponent(
  node: ComfyMountedVNode,
  missing?: null,
): ComfyMountedInstance | null {
  return isRecord(node.component) ? node.component : missing === null ? null : {};
}

/** Read the props on the supplied instance or VNode. The tab portal exposes its items on the VNode itself. */
export function mountedVueProps(source: MountedVuePropsSource): ComfyMountedProps {
  return isRecord(source.props) ? source.props : {};
}

/** A field captures its emitter once, then dispatches each accepted edit on the original instance. */
export function mountedVueModelWriter(
  instance: ComfyMountedInstance,
): ((value: unknown) => unknown) | null {
  const emit = instance.emit;
  return typeof emit === 'function'
    ? (value) => emit.call(instance, 'update:modelValue', value)
    : null;
}

/** The watcher belongs to the native component's public proxy. */
export function mountedVueProxy(instance: ComfyMountedInstance): ComfyMountedProxy {
  return isRecord(instance.proxy) ? instance.proxy : {};
}

type Subscribe = (
  source: () => unknown,
  listener: () => void,
  invalidDisposer: string,
) => () => void;

/** Register for post-render updates and retain the native stop function for the consumer's lifetime. */
export function mountedVuePostWatcher(proxy: ComfyMountedProxy): Subscribe | null {
  const watch = proxy.$watch;
  if (typeof watch !== 'function') return null;
  return (source, listener, invalidDisposer) => {
    const stop: unknown = watch.call(proxy, source, listener, { flush: 'post' });
    if (typeof stop !== 'function') throw new TypeError(invalidDisposer);
    return () => stop();
  };
}
