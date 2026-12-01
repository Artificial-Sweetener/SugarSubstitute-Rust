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

/** Exercise the installed host's keyboard capture, widget permissions and teardown independently. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const app = window.app;
    const promptWidgets = () => {
      const widgets = new Set(),
        visited = new Set();
      const visit = (graph) => {
        if (!graph || visited.has(graph)) return;
        visited.add(graph);
        for (const node of graph._nodes ?? []) {
          for (const widget of node.widgets ?? [])
            if (typeof widget.value === 'string' && widget.value.startsWith('sunlit garden'))
              widgets.add(widget);
          if (node.subgraph) visit(node.subgraph);
        }
      };
      visit(app.graph);
      return [...widgets];
    };
    window.addEventListener(
      'keydown',
      (event) => {
        if (
          event.ctrlKey &&
          event.key.toLowerCase() === 'z' &&
          event.target.closest?.('.cm-content')
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
    window.addEventListener(
      'keyup',
      (event) => {
        if (event.target.closest?.('.cm-content') && event.code === 'KeyV')
          app.canvas._key_callback(event);
      },
      true,
    );
    document.addEventListener(
      'focusin',
      (event) => {
        if (!event.target.closest?.('.cm-content')) return;
        for (const widget of promptWidgets()) {
          if (Object.getOwnPropertyDescriptor(widget, 'computedDisabled')?.configurable === false)
            continue;
          Object.defineProperty(widget, 'computedDisabled', {
            configurable: true,
            get: () => false,
            set() {},
          });
        }
      },
      true,
    );
    const configure = app.loadGraphData;
    app.loadGraphData = async function (workflow, ...args) {
      const retired = workflow?.nodes?.length === 0 ? promptWidgets() : [];
      const result = await configure.call(this, workflow, ...args);
      for (const widget of retired) widget.value = 'lost on native workflow release';
      return result;
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
