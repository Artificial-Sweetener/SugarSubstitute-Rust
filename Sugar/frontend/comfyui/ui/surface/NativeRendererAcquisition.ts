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
/** Recover native renderer acquisition without surrendering the user's requested presentation. */
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';

/** Load a native presentation for the application ComfyUI shows now, across its reconnections. */
export class NativeRendererAcquisition {
  #generation = 0;
  #depart: (() => void) | null = null;

  /** Bind recovery to the owning document. */
  constructor(private readonly document: Document) {}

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

  /** Load again whenever ComfyUI reconnected meanwhile; fail closed on any other failure. */
  async #load<Runtime>(
    generation: number,
    load: () => Promise<Runtime>,
    discard?: (value: Runtime) => void,
  ): Promise<Runtime | null> {
    while (generation === this.#generation) {
      const readiness = comfyRuntimeReadiness(this.document);
      try {
        const renderer = await load();
        if (!readiness.aborted && generation === this.#generation) return renderer;
        discard?.(renderer);
      } catch (error: unknown) {
        if (generation !== this.#generation) return null;
        if (!readiness.aborted) throw error;
      }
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
