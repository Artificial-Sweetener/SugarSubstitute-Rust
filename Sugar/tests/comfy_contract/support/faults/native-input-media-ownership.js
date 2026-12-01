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

/** Native media landmarks, image assignment, upload controls, dimensions and removal notification change. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    function moveLandmark() {
      for (const element of document.querySelectorAll('.lg-node-content'))
        element.classList.replace('lg-node-content', 'native-media-body');
    }
    new MutationObserver(moveLandmark).observe(document.body, { subtree: true, childList: true });
    moveLandmark();
    const lite = window.LiteGraph,
      create = lite.createNode;
    lite.createNode = function (type, ...args) {
      const node = create.call(this, type, ...args);
      if (type !== 'LoadImage' || !node) return node;
      const uploader = node.widgets?.find((w) => w.name === 'upload');
      if (uploader) uploader.name = 'browse_native_image';
      const setSize = node.setSize;
      node.setSize = function (size, ...rest) {
        const changed = Array.from(size);
        if (changed[0] === 290) changed[1] = Math.round(changed[1] / 2);
        return setSize.call(this, changed, ...rest);
      };
      let images = node.imgs;
      Object.defineProperty(node, 'imgs', {
        configurable: true,
        get: () => images,
        set(next) {
          if (Array.isArray(next) && !next.length && images?.length) return;
          images = next;
        },
      });
      return node;
    };
    const graph = window.app.graph,
      remove = graph.remove;
    graph.remove = function (node, ...args) {
      if (node?.type !== 'LoadImage') return remove.call(this, node, ...args);
      const callback = node.onRemoved;
      node.onRemoved = undefined;
      try {
        return remove.call(this, node, ...args);
      } finally {
        if (!node.onRemoved) node.onRemoved = callback;
      }
    };
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
