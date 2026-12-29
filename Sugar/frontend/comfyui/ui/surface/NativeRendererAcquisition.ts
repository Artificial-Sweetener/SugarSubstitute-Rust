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
/** Load a native presentation that its owner can give up while ComfyUI still delivers it. */
export class NativeRendererAcquisition {
  #generation = 0;
  #depart: (() => void) | null = null;

  /** Answer null once cancelled, at once even while ComfyUI has yet to deliver its files. */
  acquire<Runtime>(
    load: () => Promise<Runtime>,
    discard?: (value: Runtime) => void,
  ): Promise<Runtime | null> {
    this.cancel();
    const departed = new Promise<null>((resolve) => {
      this.#depart = () => resolve(null);
    });
    return Promise.race([this.#load(this.#generation, load, discard), departed]);
  }

  /** Hand back what arrives after the owner left; a failure then concerns nobody. */
  async #load<Runtime>(
    generation: number,
    load: () => Promise<Runtime>,
    discard?: (value: Runtime) => void,
  ): Promise<Runtime | null> {
    try {
      const renderer = await load();
      if (generation === this.#generation) return renderer;
      discard?.(renderer);
    } catch (error: unknown) {
      if (generation === this.#generation) throw error;
    }
    return null;
  }

  /** Retire a pending acquisition and ignore late responses from a departed presentation. */
  cancel(): void {
    this.#generation += 1;
    this.#depart?.();
    this.#depart = null;
  }
}
