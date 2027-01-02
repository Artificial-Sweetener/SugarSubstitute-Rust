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
/** Project current source membership and authoritative execution results into stable navigation. */

import type {
  WorkflowOutputItem,
  WorkflowOutputSet,
  WorkflowOutputSource,
} from '../../execution/domain/WorkflowOutput.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type { CanvasSceneSummary } from '../domain/CanvasViewPort.js';
import type {
  WorkflowResultSession,
  WorkflowSceneResult,
} from '../../execution/domain/WorkflowResultSession.js';
import type { CanvasCatalogEntry, CanvasCatalogSnapshot } from '../domain/CanvasCatalog.js';
import { canvasSessionId } from '../domain/CanvasIdentity.js';
import type { CanvasSelection } from '../domain/CanvasViewState.js';

/** Retain displayed workflow media until the first visual hands over to the current Run. */
export function canvasOutputCatalog(
  result: WorkflowResultSession,
  inventory: readonly WorkflowOutputSource[],
  inspection: CanvasSelection | null = null,
): CanvasCatalogSnapshot {
  const presentedRun = latestRun(
    result.outputs,
    Math.max(result.presentedRunOrder, result.preview?.runOrder ?? 0),
  );
  return catalog(
    result,
    inventory,
    sourceEntries(result, result.outputs, result.preview, presentedRun, inventory, inspection),
  );
}

/**
 * Project one scene of the current scene run, or every scene when `scene` is null.
 *
 * A chosen scene shows its own latest outputs and, while it is the running scene, the live
 * preview. Every queued scene retains one position for its representative image, live preview or
 * pending result. Results without several scenes project as they do without scenes.
 */
export function canvasSceneCatalog(
  result: WorkflowResultSession,
  inventory: readonly WorkflowOutputSource[],
  inspection: CanvasSelection | null,
  scene: string | null,
): CanvasCatalogSnapshot {
  const run = result.scenes;
  if (!run || run.scenes.length <= 1) return canvasOutputCatalog(result, inventory, inspection);
  const sources = new Map(inventory.map((source) => [source.id, source]));
  const first = inventory.reduce<WorkflowOutputSource | undefined>(
    (prior, source) => (!prior || source.order < prior.order ? source : prior),
    undefined,
  );
  const scenes = Object.freeze(
    run.scenes.map((entry) =>
      Object.freeze({
        key: entry.key,
        title: sceneLabel(entry),
        available:
          entry.emptyReason !== 'unqueued' &&
          (entry.outputs.some(
            (output) =>
              sources.has(output.source.id) &&
              output.items.some((item) => item.file.type !== 'input'),
          ) ||
            !!scenePreview(result, entry, sources)),
      }),
    ),
  );
  const chosen = run.scenes.find((entry) => entry.key === scene);
  if (chosen) {
    const preview = scenePreview(result, chosen, sources);
    const presentedRun = latestRun(chosen.outputs, preview?.runOrder ?? 0);
    return catalog(
      result,
      inventory,
      sourceEntries(result, chosen.outputs, preview, presentedRun, inventory, inspection),
      scenes,
      false,
    );
  }
  const entries: CanvasCatalogEntry[] = [];
  for (const entry of run.scenes) {
    if (entry.emptyReason === 'unqueued') continue;
    const { item, preview } = canvasSceneVisual(result, entry, sources);
    const source = preview
      ? sources.get(preview.sourceId)
      : item
        ? sources.get(item.provenance.sourceId)
        : first;
    if (!source) continue;
    entries.push(
      Object.freeze({
        source,
        items: Object.freeze(item ? [item] : []),
        preview,
        scene: entry.key,
        sceneEmptyReason: entry.emptyReason,
        summary: Object.freeze({
          id: source.id,
          label: sceneLabel(entry),
          breadcrumb: Object.freeze([]),
          batchCount: 1,
          preview: Boolean(preview),
          previousRun: false,
        }),
      }),
    );
  }
  return catalog(result, inventory, Object.freeze(entries), scenes, true);
}

/** A retained frame belongs only to the prompt scene that produced it. */
function scenePreview(
  result: WorkflowResultSession,
  entry: WorkflowSceneResult,
  sources: ReadonlyMap<WorkflowOutputSource['id'], WorkflowOutputSource>,
): WorkflowPreview | null {
  const preview = result.preview;
  return preview?.scene &&
    preview.scene.runId === result.scenes?.id &&
    preview.scene.key === entry.key &&
    result.scenes.running === entry.key &&
    preview.runOrder === result.runOrder &&
    sources.has(preview.sourceId)
    ? preview
    : null;
}

/** Choose the furthest submitted stage, preferring its first final over its own preview. */
export function canvasSceneVisual(
  result: WorkflowResultSession,
  entry: WorkflowSceneResult,
  sources: ReadonlyMap<WorkflowOutputSource['id'], WorkflowOutputSource>,
): { item: WorkflowOutputItem | null; preview: WorkflowPreview | null; batchCount: number } {
  let item: WorkflowOutputItem | null = null;
  let batchCount = 1;
  for (const output of entry.outputs) {
    if (!sources.has(output.source.id)) continue;
    for (const candidate of output.items) {
      if (candidate.file.type === 'input') continue;
      const { runOrder, sourceOrder } = candidate.provenance;
      if (
        !item ||
        runOrder > item.provenance.runOrder ||
        (runOrder === item.provenance.runOrder &&
          (sourceOrder > item.provenance.sourceOrder ||
            (sourceOrder === item.provenance.sourceOrder &&
              candidate.batchIndex < item.batchIndex)))
      ) {
        item = candidate;
        batchCount = output.batchCount;
      }
    }
  }
  const preview = scenePreview(result, entry, sources);
  if (
    preview?.scene &&
    (!item ||
      preview.runOrder > item.provenance.runOrder ||
      (preview.runOrder === item.provenance.runOrder &&
        preview.scene.sourceOrder > item.provenance.sourceOrder))
  )
    return { item: null, preview, batchCount: 1 };
  return { item, preview: null, batchCount };
}

/** A node can deliver a usable image before a later node fails or the worker is interrupted. */
function sceneLabel(entry: WorkflowSceneResult): string {
  if (entry.emptyReason === 'failed') return entry.title + ' · Failed';
  if (entry.emptyReason === 'cancelled') return entry.title + ' · Cancelled';
  if (entry.emptyReason === 'incomplete') return entry.title + ' · Incomplete';
  return entry.title;
}

/** Read the newest execution run among final outputs, starting from a known floor. */
function latestRun(outputs: readonly WorkflowOutputSet[], floor: number): number {
  return outputs.reduce(
    (latest, output) =>
      output.items.reduce(
        (run, item) => (item.file.type === 'input' ? run : Math.max(run, item.provenance.runOrder)),
        latest,
      ),
    floor,
  );
}

/** Project each inventory source's presented outputs and live preview, in source order. */
function sourceEntries(
  result: WorkflowResultSession,
  sourceOutputs: readonly WorkflowOutputSet[],
  livePreview: WorkflowPreview | null,
  presentedRun: number,
  inventory: readonly WorkflowOutputSource[],
  inspection: CanvasSelection | null,
): readonly CanvasCatalogEntry[] {
  const outputs = new Map(sourceOutputs.map((output) => [output.source.id, output]));
  const entries: CanvasCatalogEntry[] = [];
  for (const source of [...inventory].sort((a, b) => a.order - b.order)) {
    const output = outputs.get(source.id);
    const input = Boolean(
      output?.items.length && output.items.every((item) => item.file.type === 'input'),
    );
    const items =
      output?.items.filter(
        (item) =>
          (input && presentedRun === 0) ||
          item.provenance.runOrder === presentedRun ||
          source.id === inspection?.sourceId,
      ) ?? [];
    const preview = livePreview?.sourceId === source.id ? livePreview : null;
    if (!preview && !items.length) continue;
    entries.push(
      Object.freeze({
        source,
        items: Object.freeze(items),
        preview,
        summary: Object.freeze({
          id: source.id,
          label: source.label,
          breadcrumb: source.breadcrumb,
          batchCount: Math.max(preview ? 1 : 0, items.length ? (output?.batchCount ?? 0) : 0),
          preview: Boolean(preview),
          previousRun: Boolean(items.some((item) => item.provenance.runOrder < result.runOrder)),
        }),
      }),
    );
  }
  return qualifiedCaptions(entries);
}

/** Assemble one immutable catalog snapshot. */
function catalog(
  result: WorkflowResultSession,
  inventory: readonly WorkflowOutputSource[],
  entries: readonly CanvasCatalogEntry[],
  scenes?: readonly CanvasSceneSummary[],
  sceneOverview?: boolean,
): CanvasCatalogSnapshot {
  return Object.freeze({
    sessionId: canvasSessionId(result.context.sessionId),
    generation: result.context.generation,
    sources: inventory,
    entries: Object.freeze([...entries]),
    result,
    ...(scenes ? { scenes, sceneOverview: Boolean(sceneOverview) } : {}),
  });
}

/** Disambiguate collisions within the output catalog without prefixing every authored source caption. */
function qualifiedCaptions(entries: readonly CanvasCatalogEntry[]): readonly CanvasCatalogEntry[] {
  const labels = new Map<string, number>();
  for (const entry of entries)
    labels.set(entry.summary.label, (labels.get(entry.summary.label) ?? 0) + 1);
  const occurrences = new Map<string, number>();
  const captions = new Map<string, number>();
  for (const entry of entries) {
    const caption = [...entry.source.breadcrumb, entry.source.label].join(' / ');
    captions.set(caption, (captions.get(caption) ?? 0) + 1);
  }
  const cubes = new Map<string, number>();
  return entries.map((entry) => {
    if ((labels.get(entry.summary.label) ?? 0) <= 1) return entry;
    if (entry.source.cube) {
      // Cubes that share a name stay named for the Cube; the later ones are numbered.
      const nth = (cubes.get(entry.summary.label) ?? 0) + 1;
      cubes.set(entry.summary.label, nth);
      if (nth === 1) return entry;
      return Object.freeze({
        ...entry,
        summary: Object.freeze({
          ...entry.summary,
          label: `${entry.summary.label} (${String(nth)})`,
        }),
      });
    }
    const label = [...entry.source.breadcrumb, entry.source.label].join(' / ');
    const occurrence = (occurrences.get(label) ?? 0) + 1;
    occurrences.set(label, occurrence);
    const repeated = (captions.get(label) ?? 0) > 1;
    return Object.freeze({
      ...entry,
      summary: Object.freeze({
        ...entry.summary,
        label: repeated ? `${label} (${occurrence})` : label,
      }),
    });
  });
}
