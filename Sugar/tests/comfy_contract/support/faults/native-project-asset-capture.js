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
    const app = window.app,
      compile = app.graphToPrompt;
    app.graphToPrompt = async function (...args) {
      const result = await compile.apply(this, args);
      for (const node of Object.values(result.output ?? {}))
        if (node.class_type === 'LoadImage' && node.inputs.image === 'compat-native-blue.png')
          node.inputs.image = 'compat-native-red.png';
      return result;
    };
    window.addEventListener(
      'compatibility-native-input-titles',
      ({ detail: nodes }) => {
        for (const node of nodes) {
          let title = node.title;
          Object.defineProperty(node, 'title', {
            configurable: true,
            get() {
              return title ? 'Image asset' : '';
            },
            set(v) {
              title = v;
            },
          });
        }
      },
      { once: true },
    );
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
