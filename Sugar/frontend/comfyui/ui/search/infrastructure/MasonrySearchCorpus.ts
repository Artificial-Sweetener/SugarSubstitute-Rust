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
/** Adapt only already-projected masonry nodes and identified native rows into a finder corpus. */
import { currentComfyWidgetValue } from '../../graph/ComfyWidgetValue.js';
import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import {
  comfyWidgetOptions,
  hasTextComfyWidgetOptionLabel,
} from '../../graph/ComfyWidgetOptions.js';
import { COMFY_CARD_FIELDS } from '../../core/ComfyNodeCardLandmarks.js';
import { comfyWorkflowTypeName } from '../../graph/ComfyNodeType.js';
import { comfyWidgetName, findComfyNodeWidget } from '../../graph/ComfyNodeWidgets.js';
import type { ComfyWidget } from '../../types/graph.js';
import type {
  WorkflowMasonrySection,
  WorkflowMasonryCard,
} from '../../surface/masonry/WorkflowMasonryProjection.js';
import { cubeFacePresentedWidgets } from '../../surface/CubeFaceWidgetPolicy.js';
import { nativeNodeFieldRows } from '../../surface/NativeNodeFieldRows.js';
import { ComfyNodeVNodeIndex } from '../../surface/ComfyVueTree.js';
import { formatDisplayLabel } from '../../surface/appearance/DisplayLabels.js';
import { promptSearchIn } from '../../prompt_editor/PromptSearchSurface.js';
import type { SearchField, SearchNode } from '../domain/SearchMatching.js';
import type {
  SearchFieldSurface,
  SearchSurface,
  SearchTextControl,
} from '../presentation/SearchSurface.js';

interface SourceField {
  readonly description: Omit<SearchField, 'text'>;
  readonly widget: ComfyWidget;
}
interface SourceNode {
  readonly description: Omit<SearchNode, 'fields'>;
  readonly fields: readonly SourceField[];
}
/** Retain native references only while mounted; query and navigation never rediscover the graph. */
export class MasonrySearchCorpus implements SearchSurface {
  readonly fields = new Map<string, SearchFieldSurface>();
  readonly #cards = new Map<string, { card: WorkflowMasonryCard; cell: HTMLElement }>();
  readonly #nodes = new Map<string, SourceNode>();
  readonly #rowCards = new WeakMap<HTMLElement, string>();

  /** Convert policy-visible cards and forwarded controls in authoritative projection order. */
  constructor(
    sections: readonly WorkflowMasonrySection[],
    cells: ReadonlyMap<string, HTMLElement>,
  ) {
    for (const section of sections)
      for (const card of section.cards) {
        const cell = cells.get(card.id);
        if (card.visible && cell) this.#cards.set(card.id, { card, cell });
      }
    this.refreshCards(new Set(this.#cards.keys()));
  }
  /** Resolve mounted or recently removed native rows without inspecting arbitrary popup ancestors. */
  cardFor(row: HTMLElement): string | null {
    const id =
      row.closest<HTMLElement>('[data-masonry-card]')?.dataset.masonryCard ??
      this.#rowCards.get(row);
    return id && this.#cards.has(id) ? id : null;
  }
  /** Rebind exactly the cards identified by native row-mount changes. */
  /**
   * Whether the field read from `row` still describes it. A host mounts a row before its control
   * and its prompt editor, so a row read early has to be read again once they arrive.
   */
  describes(row: HTMLElement): boolean {
    for (const field of this.fields.values())
      if (field.row === row || field.row.contains(row))
        return field.painter === promptSearchIn(row);
    return false;
  }

  /** Every mounted card, for reading all of them again. */
  cardIds(): ReadonlySet<string> {
    return new Set(this.#cards.keys());
  }

  refreshCards(ids: ReadonlySet<string>): void {
    const nodes = new ComfyNodeVNodeIndex();
    for (const id of ids) {
      const mounted = this.#cards.get(id);
      if (!mounted) continue;
      for (const field of this.#nodes.get(id)?.fields ?? [])
        this.fields.delete(field.description.id);
      const { card, cell } = mounted;
      const rows = nativeNodeFieldRows(cell, nodes);
      const widgets = new Map(
        cubeFacePresentedWidgets(card.node).map((widget) => [comfyWidgetName(widget), widget]),
      );
      for (const source of card.widgetSources ?? []) {
        const widget = findComfyNodeWidget(source.node, () => source.name);
        if (widget) widgets.set(source.targetName, widget);
      }
      const fields: SourceField[] = [];
      for (const [key, widget] of widgets) {
        const row = rows.get(key);
        if (!row || row.hidden || row.getAttribute('aria-hidden') === 'true') continue;
        const fieldId = JSON.stringify([card.id, key]);
        const shownLabel = row.querySelector<HTMLElement>(COMFY_CARD_FIELDS.label);
        const label =
          shownLabel?.textContent?.trim() ||
          (hasTextComfyWidgetOptionLabel(widget)
            ? comfyWidgetOptions(widget).label
            : formatDisplayLabel(key));
        const painter = promptSearchIn(row);
        const surface: SearchFieldSurface = {
          id: fieldId,
          node: card.id,
          card: cell,
          row,
          label: shownLabel,
          // A prompt's own text control is hidden behind its editor, which paints for it.
          control: painter ? null : selectableControl(row),
          painter,
        };
        fields.push({ description: { id: fieldId, key, label }, widget });
        this.fields.set(fieldId, surface);
        this.#rowCards.set(row, card.id);
      }
      this.#nodes.set(id, {
        description: {
          id: card.id,
          name: card.label,
          type: comfyWorkflowTypeName(card.node),
          title: comfyNodeTitle(card.node) ?? card.label,
        },
        fields,
      });
    }
  }
  /** Snapshot what each field shows without reading popup content or rebuilding mounted lookup. */
  read(): readonly SearchNode[] {
    return [...this.#cards.keys()].flatMap((id) => {
      const node = this.#nodes.get(id);
      return node
        ? [
            {
              ...node.description,
              fields: node.fields.map((field) => ({
                ...field.description,
                text:
                  shownNumber(
                    currentComfyWidgetValue(field.widget),
                    this.fields.get(field.description.id),
                  ) ??
                  shownText(
                    currentComfyWidgetValue(field.widget),
                    this.fields.get(field.description.id),
                  ) ??
                  searchValue(currentComfyWidgetValue(field.widget)),
              })),
            },
          ]
        : [];
    });
  }
}
/**
 * A number is searched as its text box reads: one shown as 1.00 is found by 1.00, and every match
 * lies on characters the box displays. Only a box showing that same number counts; anything
 * else is searched by its value.
 */
function shownNumber(value: unknown, field: SearchFieldSurface | undefined): string | null {
  const shown = field?.control?.value;
  return typeof value === 'number' && shown !== undefined && shown.trim() && Number(shown) === value
    ? shown
    : null;
}
/**
 * Text is searched as its text box shows it: a box shows every CRLF and lone CR as one line
 * break, so a value with other line endings is searched in the box's own text and every match
 * offset, and the selection made from it, lands on the characters the box displays. A prompt
 * editor shows the value's own characters and is searched in the value.
 */
function shownText(value: unknown, field: SearchFieldSurface | undefined): string | null {
  const shown = field?.control?.value;
  return typeof value === 'string' &&
    shown !== undefined &&
    shown !== value &&
    shown === value.replace(/\r\n?/g, '\n')
    ? shown
    : null;
}
/** Preserve literal scalar semantics and exclude arbitrary structured widget payloads. */
function searchValue(value: unknown): string | null {
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}
/** Accept text-selectable native controls while excluding combo-popup search inputs. */
function selectableControl(row: HTMLElement): SearchTextControl | null {
  const textarea = row.querySelector('textarea');
  if (textarea) return textarea;
  const input = row.querySelector('input:not([role="combobox"])');
  return input instanceof HTMLInputElement &&
    ['text', 'search', 'tel', 'url', 'password'].includes(input.type)
    ? input
    : null;
}
