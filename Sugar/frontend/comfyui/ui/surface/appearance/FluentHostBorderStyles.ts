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
/** Keep Fluent buttons' own border colours when the host page sets one for every element. */

/**
 * Restate the border colours Fluent button declares for its own host element.
 *
 * Fluent styles a button's border from inside its shadow root (`:host`), and any document rule
 * for the same element beats that. ComfyUI frontends from 1.59 ship a document rule giving every
 * element `border-color: var(--border)`, which drew a grey outline round subtle, transparent and
 * primary buttons that Fluent keeps borderless. These document rules declare Fluent's own colours
 * per appearance and state, so the button looks as Fluent draws it whatever the host page sets.
 * They weigh nothing: the host's rule is layered, and a control's own border comes first.
 */
export function fluentHostBorderCss(): string {
  const disabled = ':is(:disabled,[disabled],[disabled-focusable])';
  const borderless = ':is([appearance="primary"],[appearance="subtle"],[appearance="transparent"])';
  return `
    :where(fluent-button) { border-color:var(--colorNeutralStroke1); }
    :where(fluent-button:hover) { border-color:var(--colorNeutralStroke1Hover); }
    :where(fluent-button:active) { border-color:var(--colorNeutralStroke1Pressed); }
    :where(fluent-button${borderless}) { border-color:transparent; }
    :where(fluent-button${disabled}) { border-color:var(--colorNeutralStrokeDisabled); }
    :where(fluent-button:is([appearance="subtle"],[appearance="transparent"])${disabled}) { border-color:transparent; }
  `;
}
