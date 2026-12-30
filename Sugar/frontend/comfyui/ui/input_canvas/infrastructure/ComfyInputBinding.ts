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
import { optionalComfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfySocketName } from '../../graph/ComfySocketName.js';
import { comfyNodeGraph } from '../../graph/ComfyNodeGraph.js';
import { currentLoaderFiles } from './ComfyLoaderFiles.js';
import {
  comfyNodeProperties,
  replaceComfyNodeProperties,
} from '../../graph/ComfyNodeProperties.js';
import { comfyNodeInputs } from '../../graph/ComfyNodeSockets.js';
import { comfyInputFieldName } from '../../graph/ComfyInputWidget.js';
import { assignComfyWidgetValue, currentComfyWidgetValue } from '../../graph/ComfyWidgetValue.js';

import { hasComfySocketLink } from '../../graph/ComfySocketLinks.js';
import { captureComfyGraphEdit } from '../../graph/ComfyGraphHistory.js';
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
  return Boolean(
    comfyNodeInputs(node)?.some(
      (input) => comfySocketName(input) === field && hasComfySocketLink(input),
    ),
  );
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
  /** Resolve once Comfy has finished loading the shown workflow. */
  loaded(): Promise<void>;
  /** Write what a loader in `graph` takes up by itself, as part of the workflow Comfy loaded. */
  amend(graph: ComfyNode['graph'], write: () => void): void;
  report(error: unknown): void;
  refreshPreviews(sources: readonly CanvasInputSource[]): void;
}
/** Bind exact-node native history and serialization without taking ownership of editor pixel state. */
export function createComfyInputBinding(
  node: ComfyNode,
  loader: InputLoader,
  ports: ComfyInputBindingPorts,
): InputBindingController {
  const files = currentLoaderFiles(node, loader);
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
  /** Put a binding on the node and mirror its files into the native field, inside `record`. */
  const store = (value: InputBinding, record: (write: () => void) => void): void => {
    const widget = findComfyNodeWidget(node, () => loader.field);
    const canvas = value.entries.some((entry) => entry.source.kind === 'canvas');
    const files = canvas
      ? []
      : value.entries.flatMap((entry) =>
          entry.source.kind === 'file' && entry.source.file ? [entry.source.file] : [],
        );
    const normalized = { ...value, files };
    const nativeValue = loader.ordered ? files : (files[0] ?? '');
    const choices = optionalComfyWidgetOptions(widget)?.values;
    if (Array.isArray(choices))
      for (const file of files)
        if (ports.verifiedFile(file) && !choices.includes(file)) choices.push(file);
    if (
      JSON.stringify(readInputBinding(comfyNodeProperties(node), loader.kind, loader.field)) ===
        JSON.stringify(normalized) &&
      JSON.stringify(widget ? currentComfyWidgetValue(widget) : undefined) ===
        JSON.stringify(nativeValue)
    )
      return;
    record(() => {
      replaceComfyNodeProperties(
        node,
        withInputBinding(comfyNodeProperties(node), loader.kind, normalized),
      );
      if (widget) {
        assignComfyWidgetValue(widget, nativeValue);
      }
    });
  };
  /** Persist a choice the person made: one undo step. */
  const write = (value: InputBinding): void =>
    store(value, captureComfyGraphEdit(comfyNodeGraph(node)));
  /** Record what the loader takes up by itself: part of the loaded workflow, never an undo step. */
  const amend = (put: () => void): void => ports.amend(comfyNodeGraph(node), put);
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
  const restoreGenerated = async (
    saved: InputBinding,
    active: () => boolean,
  ): Promise<InputBinding> => {
    const files = generatedSources(node, loader.field);
    if (!files || !saved.entries.some(restores)) return saved;
    const available = await Promise.all(
      files.map((file) =>
        ports.verifyFile(file).catch((error: unknown) => {
          ports.report(error);
          return false;
        }),
      ),
    );
    await ports.loaded();
    if (!active() || JSON.stringify(generatedSources(node, loader.field)) !== JSON.stringify(files))
      return saved;
    const current = readInputBinding(comfyNodeProperties(node), loader.kind, loader.field) ?? saved;
    const restored = withGeneratedSources(current, loader.ordered, files, available, restores);
    amend(() => {
      forgetGeneratedSources(node, loader.field);
      if (restored) store(restored, (put) => put());
    });
    return readInputBinding(comfyNodeProperties(node), loader.kind, loader.field) ?? current;
  };
  return new InputBindingController(
    loader,
    {
      read: () => readInputBinding(comfyNodeProperties(node), loader.kind, loader.field),
      load: async (active) => {
        if (isComfyInputSourceLinked(node, loader.field))
          throw new Error('Disconnect the linked source field before selecting a canvas source.');
        const saved =
          readInputBinding(comfyNodeProperties(node), loader.kind, loader.field) ??
          (loader.kind === 'mask' ? await ports.legacy.read(comfyNodeProperties(node)) : null);
        if (saved && saved.field !== loader.field)
          throw new Error('The saved source loader definition changed.');
        for (const entry of saved?.entries ?? [])
          if (
            entry.source.kind === 'file' &&
            entry.source.file &&
            !(await ports.verifyFile(entry.source.file))
          )
            throw new Error('The selected input source file is unavailable.');
        // Comfy takes the workflow as it stands when its load ends; nothing is written before that.
        await ports.loaded();
        return saved ? await restoreGenerated(saved, active) : saved;
      },
      write,
      restore: (value) => store(value, amend),
      files: () => currentLoaderFiles(node, loader),
      settings: () =>
        inputLoaderSettings(
          loader,
          Object.fromEntries(
            (comfyNodeWidgets(node) ?? []).flatMap((widget) =>
              comfyWidgetName(widget) &&
              isSerializedWidget(widget) &&
              !comfyNodeInputs(node)?.some(
                (input) =>
                  hasComfySocketLink(input) &&
                  comfyInputFieldName(input) === comfyWidgetName(widget),
              )
                ? [[comfyWidgetName(widget), currentComfyWidgetValue(widget)]]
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
