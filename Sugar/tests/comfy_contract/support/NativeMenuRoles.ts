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
/** The sixteen native slots in each supported PrimeVue menu family. */
export const nativeMenuRoles = {
  background: 'surface',
  'border-color': 'stroke',
  'border-radius': 'radius',
  shadow: 'shadow',
  color: 'text',
  'list-padding': 'padding',
  'item-padding': 'row-padding',
  'item-border-radius': 'row-radius',
  'item-color': 'text',
  'item-focus-color': 'text',
  'item-active-color': 'text',
  'item-focus-background': 'row-hover',
  'item-active-background': 'row-pressed',
  'item-icon-color': 'text',
  'item-icon-focus-color': 'text',
  'separator-border-color': 'separator',
} as const;

/** Computed menu roles on the original extension and pinned native graph under the dark Fluent palette. */
export const fluentDarkMenuValues = {
  surface: '#292929',
  stroke: 'transparent',
  radius: '4px',
  shadow: '0 0 2px rgba(0,0,0,0.24), 0 8px 16px rgba(0,0,0,0.28)',
  text: '#d6d6d6',
  padding: '4px',
  'row-padding': '0 6px',
  'row-radius': '4px',
  'row-hover': '#3d3d3d',
  'row-pressed': '#1f1f1f',
  separator: '#525252',
} as const;
