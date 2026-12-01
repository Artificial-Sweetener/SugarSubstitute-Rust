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

/** A changed legacy renderer rewrites native drawing state and reads different layout properties. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const canvas = window.app.canvas,
      lite = window.LiteGraph;
    const original = canvas.drawNode;
    canvas.drawNode = function (node, context, ...args) {
      if (node.subgraph && !node.graph && node.skip_subgraph_button === false)
        node.skip_subgraph_button = true;
      const result = original.call(this, node, context, ...args);
      if (node.widgets_up === true) {
        node.flags.collapsed = true;
        node.widgets_start_y = 38;
        const height = node.widgets?.find((w) => w.name === 'height');
        if (height) height.label = 'Height';
        if (node.widgets) node.widgets = node.widgets.filter((w) => w.name !== 'width');
        if (node.skip_subgraph_button === true) {
          node.onDrawTitleBox?.(context, {});
          node.skip_subgraph_button = false;
        }
      }
      return result;
    };
    const create = lite.createNode;
    lite.createNode = function(type, ...args) {
      const node = create.call(this,type,...args);
      if (node?.subgraph && /^[0-9a-f-]{36}$/i.test(type))
        Object.defineProperty(node,'skip_subgraph_button',{configurable:true,get:()=>true,set(){}});
      return node;
    };
    const registered = lite.registered_node_types.EmptyImage;
    if (registered) {
      for (const key of ['slot_start_y', 'min_height'])
        Object.defineProperty(registered, key, {
          configurable: true,
          get() {
            return 0;
          },
          set() {},
        });
    }
    const mode = Object.getOwnPropertyDescriptor(lite, 'vueNodesMode');
    if (!mode || mode.configurable) {
      let current = lite.vueNodesMode;
      Object.defineProperty(lite, 'vueNodesMode', {
        configurable: true,
        get() {
          const value = mode?.get ? mode.get.call(this) : current;
          return value === true ? 'vue' : value;
        },
        set(value) {
          if (mode?.set) mode.set.call(this, value);
          else current = value;
        },
      });
    }
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
