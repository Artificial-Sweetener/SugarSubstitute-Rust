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
/** Rank compact catalog rows and return positions into the host's validated snapshot. */
import {
  compareRankedLoras,
  loraNameKey,
  loraSearchFields,
  scoreLora,
  withoutLoraExtension,
  type LoraSearchFields,
} from '../../../sugarprompt/services/src/index.js';
import {
  installInDedicatedWorker,
  type DedicatedWorkerPort,
} from '../core/DedicatedWorkerRealm.js';
import { searchTextMatches } from './ModelPickerChoices.js';
import {
  readModelSearchRequest,
  type SearchHit,
  type SearchResult,
  type Surface,
} from './ModelSearchTransport.js';

interface IndexedRow {
  position: number;
  readonly text: string;
  readonly fields: LoraSearchFields | null;
}
/** Keep one ordered view per surface. Only inline matches need LoRA ranking fields. */
class View {
  readonly rows = new Map<string, IndexedRow>();
  order: readonly string[] = [];
  readonly recent = new Map<string, SearchResult>();
}

/** Answer each admitted query from the views the page keeps current; a malformed request throws. */
export function installModelSearchWorker(scope: DedicatedWorkerPort): void {
  const views = new Map<Surface, View>();
  scope.addEventListener('message', (event) => {
    const data = readModelSearchRequest(event.data);
    const view = views.get(data.surface) ?? new View();
    views.set(data.surface, view);
    const { rows, recent } = view;
    if ('changed' in data) {
      recent.clear();
      for (const row of data.changed) {
        const promptName = withoutLoraExtension(row.value);
        const basename = promptName.split(/[\\/]/u).at(-1) ?? promptName;
        rows.set(row.id, {
          position: rows.get(row.id)?.position ?? -1,
          text: row.text,
          fields:
            data.surface === 'inline'
              ? loraSearchFields(
                  { basename, promptName, backendValue: row.value },
                  row.title || row.value,
                  row.text,
                )
              : null,
        });
      }
      if (data.order) {
        const order = (view.order = data.order);
        const retained = new Set(order);
        for (const id of rows.keys()) if (!retained.has(id)) rows.delete(id);
        for (const [position, id] of order.entries()) {
          const row = rows.get(id);
          if (!row) throw new Error('Missing model search row');
          row.position = position;
        }
      }
      return;
    }
    const { order } = view;
    const cacheKey = JSON.stringify(data.terms);
    const prior = recent.get(cacheKey);
    if (prior) {
      scope.postMessage(prior);
      return;
    }
    const send = (result: SearchResult): void => {
      if (result.length <= 256 && cacheKey.length <= 512) {
        if (recent.size >= 12) recent.delete(recent.keys().next().value ?? '');
        recent.set(cacheKey, result);
      }
      scope.postMessage(result);
    };
    if (data.surface !== 'inline') {
      const allowed = data.candidates ? new Set(data.candidates) : null;
      const positions: number[] = [];
      for (const [i, id] of order.entries()) {
        if (allowed && !allowed.has(id) && !id.startsWith('literal:')) continue;
        const row = rows.get(id);
        if (row && searchTextMatches(row.text, data.terms)) positions.push(i);
      }
      send(positions);
      return;
    }
    const key = loraNameKey(data.terms[0] ?? '');
    const matches: { fields: LoraSearchFields; hit: SearchHit }[] = [];
    for (const id of data.candidates ?? order) {
      const row = rows.get(id);
      if (!row?.fields || !searchTextMatches(row.text, data.terms)) continue;
      const score = scoreLora(row.fields, key);
      if (score) matches.push({ fields: row.fields, hit: { position: row.position, ...score } });
    }
    if (key)
      matches.sort(
        (a, b) =>
          a.hit.score - b.hit.score ||
          compareRankedLoras(a.fields, b.fields) ||
          a.hit.position - b.hit.position,
      );
    send(matches.map((match) => match.hit));
  });
}

installInDedicatedWorker(installModelSearchWorker);
