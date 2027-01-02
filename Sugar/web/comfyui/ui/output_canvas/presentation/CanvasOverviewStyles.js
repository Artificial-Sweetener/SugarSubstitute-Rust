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
/** Style the overview grid's controls independently of the presenter painting its images. */
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
/** Install transparent grid rules shared by browser-painted and natively painted overviews. */
export function ensureCanvasOverviewStyles(document) {
    if (document.getElementById('sugarcubes-output-overview-styles'))
        return;
    const style = document.createElement('style');
    style.id = 'sugarcubes-output-overview-styles';
    style.textContent = `
    .sc-output-overview { position:absolute; inset:0; min-height:0; overflow:auto; overflow-x:hidden; overscroll-behavior:contain;
      color:var(${comfyStyleProperty.foregroundColor},#ddd); }
    .sc-output-overview[hidden] { display:none; }
    .sc-output-overview-track { position:relative; min-height:100%; }
    .sc-output-overview-window { position:absolute; display:grid; }
    .sc-output-overview-cell { position:relative; margin:0; min-width:0; min-height:0; display:flex;
      padding:0; border-radius:0; border:0; color:inherit; background:transparent; cursor:pointer; }
    .sc-output-overview-cell:focus-visible { outline:2px solid var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e)); outline-offset:-2px; }
    .sc-output-overview-cell-status { position:absolute; inset:0; display:grid; place-items:center; font-size:12px; }
    .sc-output-overview-cell-status:empty { display:none; }
    .sc-output-overview-image { min-height:0; width:100%; height:100%; display:flex; align-items:center; justify-content:center; }
    .sc-output-overview-thumbnail { width:100%; height:100%; object-fit:contain; }
    .sc-output-overview-on-image,
    .sc-output-overview-image:not(:empty) + .sc-output-overview-cell-status { top:auto; right:10px; }
    .sc-output-overview-on-image,
    .sc-output-overview-image:not(:empty) + .sc-output-overview-cell-status,
    .sc-output-media-badge { position:absolute; left:10px; bottom:10px; padding:3px 8px;
      border-radius:6px; background:#000b; color:white; font-size:12px; pointer-events:none; }
  `;
    document.head.append(style);
}
