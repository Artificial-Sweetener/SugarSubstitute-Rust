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
/** Adapt native node persistence and widget commits to the shared mask binding use case. */
import { comfyInputFieldName } from '../../graph/ComfyInputWidget.js';
import { assignComfyWidgetValue } from '../../graph/ComfyWidgetValue.js';
import { replaceComfyNodeProperties } from '../../graph/ComfyNodeProperty.js';
import { hasComfySocketLink } from '../../graph/ComfySocketLinks.js';
import { beginComfyGraphChange, finishComfyGraphChange } from '../../graph/ComfyGraphHistory.js';
import {
  comfyWidgetName,
  comfyNodeWidgets,
  findComfyNodeWidget,
} from '../../graph/ComfyNodeWidgets.js';
import { isSerializedWidget } from '../../graph/WidgetValueSerialization.js';
import type { ComfyNode } from '../../types/graph.js';
import { inputLabel, type InputLoader } from '../domain/InputLoader.js';
import { inputLoaderSettings } from '../domain/InputLoaderSettings.js';
import type { InputCanvasCapabilities, InputPreviewPort } from '../application/InputEditorPorts.js';
import type { MaskEditingPort } from '../application/MaskEditingPort.js';
import { InputBindingController } from '../application/InputBindingController.js';
import type { CanvasSourceHost } from '../../core/embedded/CanvasRuntime.js';
import type { CanvasInputSource } from '../../core/embedded/CanvasRuntime.js';
import { type InputBinding, type InputEntry } from '../domain/InputBinding.js';
import { readInputBinding, withInputBinding } from './InputBindingMetadata.js';
import { observeInputLoaderWidgets } from './ComfyInputWidgetObserver.js';
import type { LegacyMaskMigration } from './LegacyMaskMigration.js';
import {
  forgetGeneratedSources,
  generatedSources,
  withGeneratedSources,
} from './GeneratedMaskSources.js';

/** Identify source fields authored by a native link instead of a selectable file or canvas. */
export function isComfyInputSourceLinked(node: ComfyNode, field: string): boolean {
  return Boolean(node.inputs?.some((input) => input.name === field && hasComfySocketLink(input)));
}

/** Supply native boundaries without leaking editor or browser APIs into source-state policy. */
export interface ComfyInputBindingPorts {
  host(id?: string): CanvasSourceHost | null;
  readonly canvases: InputCanvasCapabilities;
  readonly files: InputPreviewPort;
  readonly maskEditing: MaskEditingPort;
  readonly legacy: Pick<LegacyMaskMigration, 'read'>;
  verifyFile(file: string): Promise<boolean>;
  verifiedFile(file: string): boolean;
  report(error: unknown): void;
  refreshPreviews(sources: readonly CanvasInputSource[]): void;
}
/** Bind exact-node native history and serialization without taking ownership of editor pixel state. */
export function createComfyInputBinding(
  node: ComfyNode,
  loader: InputLoader,
  ports: ComfyInputBindingPorts,
): InputBindingController {
  const files = sourceFiles(node, loader.field);
  const initial: InputBinding = {
    version: 2,
    field: loader.field,
    files,
    entries: (files.length ? files : [null]).map((file, index) => ({
      id: crypto.randomUUID(),
      label: inputLabel(loader.kind) + ' ' + String(index + 1),
      source: { kind: 'file', file },
    })),
    selected: null,
  };
  const state: InputBinding = { ...initial, selected: initial.entries[0]?.id ?? null };
  /** Persist a binding on the node and mirror its files into the native field. */
  const write = (value: InputBinding): void => {
    const widget = findComfyNodeWidget(node, () => loader.field);
    const canvas = value.entries.some((entry) => entry.source.kind === 'canvas');
    const files = canvas
      ? []
      : value.entries.flatMap((entry) =>
          entry.source.kind === 'file' && entry.source.file ? [entry.source.file] : [],
        );
    const normalized = { ...value, files };
    const nativeValue = loader.ordered ? files : (files[0] ?? '');
    const choices = widget?.options?.values;
    if (Array.isArray(choices))
      for (const file of files)
        if (ports.verifiedFile(file) && !choices.includes(file)) choices.push(file);
    if (
      JSON.stringify(readInputBinding(node.properties, loader.kind, loader.field)) ===
        JSON.stringify(normalized) &&
      JSON.stringify(widget?.value) === JSON.stringify(nativeValue)
    )
      return;
    const graph = node.graph;
    beginComfyGraphChange(graph);
    try {
      replaceComfyNodeProperties(node, withInputBinding(node.properties, loader.kind, normalized));
      if (widget) {
        assignComfyWidgetValue(widget, nativeValue);
      }
    } finally {
      finishComfyGraphChange(graph);
    }
  };
  /** Whether an entry takes back the file it was queued with: see `withGeneratedSources`. */
  const restores = (entry: InputEntry): boolean =>
    entry.source.kind === 'canvas' &&
    (loader.kind === 'image' ||
      !ports.host(entry.source.canvasId) ||
      (entry.source.target.kind === 'layer' && ports.canvases.provisions(entry.source.canvasId)));
  /**
   * Give a loader loaded from a generated image the files it was queued with.
   *
   * The binding is read again once the files are verified, because provisioning can rebind its
   * entries meanwhile, and it is written at once: the controller discards a load that such a
   * rebinding overtook.
   */
  const restoreGenerated = async (saved: InputBinding): Promise<InputBinding> => {
    const files = generatedSources(node, loader.field);
    if (!files || !saved.entries.some(restores)) return saved;
    forgetGeneratedSources(node, loader.field);
    const available = await Promise.all(
      files.map((file) =>
        ports.verifyFile(file).catch((error: unknown) => {
          ports.report(error);
          return false;
        }),
      ),
    );
    const current = readInputBinding(node.properties, loader.kind, loader.field) ?? saved;
    const restored = withGeneratedSources(current, loader.ordered, files, available, restores);
    if (!restored) return current;
    write(restored);
    return readInputBinding(node.properties, loader.kind, loader.field) ?? restored;
  };
  return new InputBindingController(
    loader,
    {
      read: () => readInputBinding(node.properties, loader.kind, loader.field),
      load: async () => {
        if (isComfyInputSourceLinked(node, loader.field))
          throw new Error('Disconnect the linked source field before selecting a canvas source.');
        const saved =
          readInputBinding(node.properties, loader.kind, loader.field) ??
          (loader.kind === 'mask' ? await ports.legacy.read(node.properties) : null);
        if (saved && saved.field !== loader.field)
          throw new Error('The saved source loader definition changed.');
        for (const entry of saved?.entries ?? [])
          if (
            entry.source.kind === 'file' &&
            entry.source.file &&
            !(await ports.verifyFile(entry.source.file))
          )
            throw new Error('The selected input source file is unavailable.');
        return saved ? await restoreGenerated(saved) : saved;
      },
      write,
      files: () => sourceFiles(node, loader.field),
      settings: () =>
        inputLoaderSettings(
          loader,
          Object.fromEntries(
            (comfyNodeWidgets(node) ?? []).flatMap((widget) =>
              comfyWidgetName(widget) &&
              isSerializedWidget(widget) &&
              !node.inputs?.some(
                (input) =>
                  hasComfySocketLink(input) &&
                  comfyInputFieldName(input) === comfyWidgetName(widget),
              )
                ? [[comfyWidgetName(widget), widget.value]]
                : [],
            ),
          ),
        ),
      subscribe: (changed) => observeInputLoaderWidgets(node, loader, changed, ports.report),
    },
    state,
    ports.host,
    ports.files,
    () => crypto.randomUUID(),
    ports.report,
    ports.maskEditing,
    ports.canvases,
    (sources) => ports.refreshPreviews(sources),
  );
}
/** Validate dynamic native file values before they enter binding policy. */
function sourceFiles(node: ComfyNode, field: string): readonly string[] {
  const value = findComfyNodeWidget(node, field)?.value;
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value) || value.some((file: unknown) => typeof file !== 'string'))
    throw new Error('A source loader must choose a file or an ordered file list.');
  return value.filter((file): file is string => typeof file === 'string' && Boolean(file));
}
