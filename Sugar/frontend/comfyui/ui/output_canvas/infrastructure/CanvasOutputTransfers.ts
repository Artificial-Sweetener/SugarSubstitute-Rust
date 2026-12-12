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
/** Adapt actual output items to the saving owner's backend or retained-only source ports. */
import type { CanvasAttachmentOptions } from './CanvasAttachmentOptions.js';
import type {
  BrowserOutputTransfer,
  OutputFileContent,
  OutputTransferCapabilities,
} from '../../output_saving/BrowserOutputTransfer.js';
import type { WorkflowOutputItem } from '../../execution/domain/WorkflowOutput.js';
import { canvasMediaAvailable } from '../domain/CanvasMedia.js';
import { retainedCanvasOutput } from './RetainedCanvasOutput.js';

const unavailable: OutputTransferCapabilities = Object.freeze({
  copy: false,
  file: false,
  drag: false,
  photoshop: false,
});

/** Combine final availability with the transfer owner's live or retained-byte capabilities. */
export function canvasOutputTransfers(
  transfer: Pick<
    BrowserOutputTransfer,
    'copy' | 'fileAction' | 'profile' | 'capabilities' | 'photoshop' | 'drag'
  >,
): Pick<
  CanvasAttachmentOptions,
  'copy' | 'fileAction' | 'mediaProfile' | 'mediaCapabilities' | 'photoshop' | 'drag'
> {
  const subject = (item: WorkflowOutputItem) => {
    const content: OutputFileContent = item.mediaKind === 'image' ? 'image' : 'media';
    const retained = canvasMediaAvailable(item) ? retainedCanvasOutput(item) : undefined;
    const actions = canvasMediaAvailable(item)
      ? transfer.capabilities(content, retained)
      : unavailable;
    return { content, retained, actions };
  };
  return {
    copy: (item, accepts, format, signal) => {
      const { actions, retained } = subject(item);
      return actions.copy
        ? transfer.copy(item.file, accepts, format, signal, retained)
        : Promise.resolve(false);
    },
    fileAction: (item, accepts, signal) => {
      const { actions, content, retained } = subject(item);
      return actions.file
        ? transfer.fileAction(item.file, accepts, signal, content, retained)
        : Promise.resolve(false);
    },
    mediaProfile: (item) => transfer.profile(item ? subject(item).retained : undefined),
    mediaCapabilities: (item) => subject(item).actions,
    photoshop: (document, layers, accepts, signal) => {
      const files = [];
      for (const layer of layers) {
        const { actions, retained } = subject(layer.item);
        if (!actions.photoshop) return Promise.resolve(false);
        files.push({ file: layer.item.file, name: layer.name, ...(retained ? { retained } : {}) });
      }
      return transfer.photoshop(document, files, accepts, signal);
    },
    drag: (item, signal) => {
      const { actions, retained } = subject(item);
      return actions.drag ? transfer.drag(item.file, signal, retained) : Promise.resolve(null);
    },
  };
}
