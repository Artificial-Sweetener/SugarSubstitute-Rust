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
/** Own one browsing session over a set of models: search text, folder, current tile and keys. */
import { computed, ref, watch, shallowRef, onScopeDispose } from 'vue';
import type { ModelCatalogItem } from '../ModelCatalog.js';
import { filterModelChoices } from '../ModelPickerChoices.js';
import { modelChoiceCompletion } from '../ModelPickerCompletion.js';
import { modelWallNeighbor } from '../ModelPickerNavigation.js';

/** Keys that move the current tile across the wall. */
const WALL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

/**
 * Browse the given models the way every picker popup does.
 *
 * The attached field and the standalone chooser share this, so search, folders, completion and
 * wall movement cannot drift apart. It never commits a choice: the caller decides what choosing
 * the current model means.
 */
export function useModelBrowsing(
  items: () => readonly ModelCatalogItem[],
  surface: 'chooser' | 'field',
  service?: Pick<import('../ModelSearch.js').ModelSearch, 'browser'> | null,
) {
  const query = ref('');
  const folder = ref('');
  const active = ref(0);
  // The wall reports its measured width; until then it lays out at its own initial width.
  const wallWidth = ref(540);
  const choices = computed(items);
  const browse = computed(() => service?.browser(surface, choices.value));
  const pending = ref(false);
  const matches = shallowRef<readonly ModelCatalogItem[]>([]);
  const navigable = computed(() => (query.value ? matches.value : choices.value));
  const visible = computed(() =>
    folder.value
      ? navigable.value.filter(
          (item) => item.folder === folder.value || item.folder.startsWith(folder.value + '/'),
        )
      : navigable.value,
  );
  let generation = 0;
  let deferred: (() => void)[] = [];
  let preserve: string | undefined;
  onScopeDispose(() => {
    generation++;
    deferred = [];
  });
  watch(
    [choices, query],
    ([next, text], [before, prior]) => {
      const token = ++generation;
      if (text !== prior) deferred = [];
      const selected =
        preserve ??
        (text === prior
          ? (prior ? matches.value : before).filter(
              (item) =>
                !folder.value ||
                item.folder === folder.value ||
                item.folder.startsWith(folder.value + '/'),
            )[active.value]?.value
          : undefined);
      preserve = undefined;
      if (
        next !== before &&
        folder.value &&
        !next.some(
          (item) => item.folder === folder.value || item.folder.startsWith(folder.value + '/'),
        )
      )
        folder.value = '';
      const publish = (result: readonly ModelCatalogItem[]) => {
        if (token !== generation) return;
        matches.value = result;
        const index =
          selected === undefined ? -1 : visible.value.findIndex((item) => item.value === selected);
        active.value =
          index < 0 ? Math.max(0, Math.min(active.value, visible.value.length - 1)) : index;
        pending.value = false;
        const actions = deferred;
        deferred = [];
        for (const action of actions) action();
      };
      if (!text) {
        publish([]);
        return;
      }
      const search = browse.value;
      if (!search || typeof Worker === 'undefined') {
        publish(filterModelChoices(next, text, ''));
        return;
      }
      pending.value = true;
      void search(text, () => token === generation).then(publish);
    },
    { flush: 'sync' },
  );
  const completion = computed(() =>
    pending.value ? null : modelChoiceCompletion(visible.value[active.value], query.value),
  );
  const ready = (action: () => void): void => {
    if (pending.value) deferred.push(action);
    else action();
  };
  const complete = (): boolean => {
    if (pending.value) {
      ready(() => complete());
      return true;
    }
    const accepted = completion.value;
    if (!accepted) return false;
    preserve = visible.value[active.value]?.value;
    query.value = accepted.text;
    return true;
  };
  return {
    pending,
    accept(select: (item: ModelCatalogItem) => void): void {
      ready(() => {
        const item = visible.value[active.value];
        if (item) select(item);
      });
    },
    query,
    folder,
    active,
    wallWidth,
    /** Models matching the search inside the open folder, in wall order. */
    visible,
    /** Models matching the search in every folder, from which the folder strip is built. */
    navigable,
    /** The display-only completion of the search text against the current model. */
    completion,
    /** Start at the root with no search, on the model with this value when it is shown. */
    restart(current = ''): void {
      query.value = '';
      folder.value = '';
      active.value = Math.max(
        0,
        visible.value.findIndex((item) => item.value === current),
      );
    },
    /** Replace the search text and return to the first match. */
    search(text: string): void {
      query.value = text;
      active.value = 0;
    },
    /** Open one folder and return to its first model. */
    open(path: string): void {
      folder.value = path;
      active.value = 0;
    },
    /** Extend the search to its completion, keeping the same model current. */
    complete,
    /** Move the current tile for one wall key; other keys are not handled. */
    move(key: string): boolean {
      if (!WALL_KEYS.has(key)) return false;
      ready(() => {
        active.value = modelWallNeighbor(visible.value, wallWidth.value, active.value, key);
      });
      return true;
    },
  };
}
