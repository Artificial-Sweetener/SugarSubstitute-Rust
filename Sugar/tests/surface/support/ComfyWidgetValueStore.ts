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
/** Comfy's widget value store as SugarCubes fields reach it, with after-hooks a test can hold. */
type Listener = (context: Record<string, unknown>) => void;

/**
 * Comfy's value store as fields see it: registration keeps a known widget's value. A held store
 * keeps each action's after-hooks until the test releases them, as an asynchronous action would.
 */
export function valueStore({ held = false } = {}) {
  const widgets = new Map<
    string,
    { state: Record<string, unknown>; render: Record<string, unknown> }
  >();
  const listeners = new Set<Listener>();
  const pending: (() => void)[] = [];
  const store = {
    widgets,
    listeners,
    /** Run the after-hooks a held store kept back. */
    release() {
      for (const run of pending.splice(0)) run();
    },
    registerWidget(
      id: string,
      state: Record<string, unknown>,
      render: Record<string, unknown> = {},
    ) {
      const known = widgets.get(id);
      if (known && known.state.type === state.type) {
        Object.assign(known.state, { ...state, value: known.state.value });
        Object.assign(known.render, render);
        return known.state;
      }
      widgets.set(id, { state: { ...state }, render: { ...render } });
      return widgets.get(id)?.state;
    },
    getWidget: (id: string) => widgets.get(id)?.state,
    getWidgetRenderState: (id: string) => widgets.get(id)?.render,
    setValue(id: string, value: unknown) {
      const after: (() => void)[] = [];
      for (const listener of listeners)
        listener({
          name: 'setValue',
          args: [id, value],
          after: (run: () => void) => after.push(run),
        });
      const state = widgets.get(id)?.state;
      if (state) state.value = value;
      if (held) pending.push(...after);
      else for (const run of after) run();
      return state !== undefined;
    },
    clearGraph(graphId: string) {
      for (const id of [...widgets.keys()]) if (id.startsWith(`${graphId}:`)) widgets.delete(id);
    },
    $onAction(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}
