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

/** Change only the isolated Comfy installation used to prove live service and graph failures. */

function changeInstalledServices() {
  const app = window.app;
  const mounted = document.querySelector('#vue-app')?.__vue_app__;
  const stores = mounted?.config.globalProperties.$pinia?._s;
  if (
    !window.SugarCubes ||
    !app ||
    app.extensionManager?.spinner !== false ||
    !app.ui?.settings ||
    !stores?.has('command') ||
    !stores.has('queue')
  ) {
    requestAnimationFrame(changeInstalledServices);
    return;
  }
  const historicalToast = mounted.config.globalProperties.$toast;
  if (historicalToast) {
    const add = historicalToast.add.bind(historicalToast);
    historicalToast.add = (message) => add({ ...message, summary: 'Changed native toast title' });
  }
  const setStore = stores.set.bind(stores);
  stores.set = (key, value) => {
    if ((key === 'command' || key === 'queue') && stores.has(key)) return stores;
    return setStore(key, value);
  };
  const settings = app.ui.settings;
  const register = settings.addSetting.bind(settings);
  settings.addSetting = (definition) => {
    if (definition.id === 'SugarCompatibility.RegistryProbe') return;
    if (definition.id === 'SugarCompatibility.TypedChoice') {
      return register({
        ...definition,
        options: definition.options.map((item) => ({ ...item, value: String(item.value) })),
      });
    }
    return register(definition);
  };
  const write = settings.setSettingValue.bind(settings);
  settings.setSettingValue = (key, value) => {
    if (
      key === 'Comfy.Keybinding.NewBindings' &&
      value?.some((binding) => binding.commandId === 'SugarCubes.ToggleConsole')
    ) {
      value = value.filter((binding) => binding.commandId !== 'SugarCubes.ToggleConsole');
    }
    return write(key, value);
  };
  const graph = Object.getPrototypeOf(app.graph);
  const remove = graph.remove;
  graph.remove = function (item, ...args) {
    if (this.name?.startsWith('Cube:') && this._nodes?.includes(item)) return;
    return remove.call(this, item, ...args);
  };
  document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
}
window.addEventListener('sugar-compatibility-arm', changeInstalledServices, { once: true });
