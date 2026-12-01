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

window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const graph = window.LiteGraph.LGraph.prototype,
      serialize = graph.serialize;
    graph.serialize = function (...args) {
      const saved = serialize.apply(this, args);
      const metadata = saved.extra?.sugarcubes_relations;
      if (!metadata || !Object.values(metadata.nodeLinks ?? {}).some(Boolean)) return saved;
      return {
        ...saved,
        extra: { ...saved.extra, sugarcubes_relations: { ...metadata, nodeLinks: {} } },
      };
    };
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      return set.call(
        this,
        name,
        name === 'data-testid' && value === 'widget-select-default-search-input'
          ? 'native-select-search-v2'
          : value,
      );
    };
    const extension = window.app.extensions.find((ext) => ext.name === 'SugarCubes.UI');
    if (extension) extension.refreshComboInNodes = () => {};
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
