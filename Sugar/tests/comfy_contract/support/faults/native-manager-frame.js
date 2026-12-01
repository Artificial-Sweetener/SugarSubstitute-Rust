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

/** An upstream Manager changes icon identity and routes its command to regular settings. */
window.addEventListener(
  'sugar-compatibility-arm',
  () => {
    const commands = window.app.extensionManager.command;
    const execute = commands.execute;
    commands.execute = function (id, ...args) {
      return execute.call(
        this,
        id === 'Comfy.Manager.CustomNodesManager.ShowCustomNodesMenu' ? 'Comfy.ShowSettings' : id,
        ...args,
      );
    };
    function refresh() {
      for (const icon of document.querySelectorAll('[class~="icon-[comfy--extensions-blocks]"]')) {
        icon.classList.replace('icon-[comfy--extensions-blocks]', 'icon-[lucide--blocks]');
      }
    }
    new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
    refresh();
    document.querySelector('meta[name="sugar-compatibility-fault"]').content = 'ready';
  },
  { once: true },
);
