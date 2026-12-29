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
/** Name the frontend and the SugarCubes a checkpoint comes from. */
import type { AboutInformationSource } from '../../settings/AboutInformation.js';

const UNKNOWN = 'Unavailable';

/** The loaded page keeps both for its whole life, so ComfyUI is asked until it answered once. */
export class ComfyProducerVersions {
  #sugarcubes = UNKNOWN;
  constructor(
    private readonly frontend: () => unknown,
    private readonly information: Pick<AboutInformationSource, 'load'>,
  ) {}

  async read(): Promise<{ readonly frontend: string; readonly sugarcubes: string }> {
    if (this.#sugarcubes === UNKNOWN) {
      const { components } = await this.information.load();
      const own = components.find((component) => component.name === 'SugarCubes');
      this.#sugarcubes = own?.version ?? UNKNOWN;
    }
    const frontend = this.frontend();
    return {
      frontend: typeof frontend === 'string' && frontend.length ? frontend : UNKNOWN,
      sugarcubes: this.#sugarcubes,
    };
  }
}
