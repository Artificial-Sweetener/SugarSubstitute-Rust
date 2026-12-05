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
/** Measure the installed LiteGraph context menu across frame transitions. */
import { test, expect } from '../support/LiveComfy.js';
import { setting } from '../support/NativeWorkflow.js';

import type { Page } from '@playwright/test';

async function sampleClassicMenu(page: Page, enabled: boolean) {
  await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), enabled);
  return page.evaluate(() => {
    interface Entry {
      content: string;
      disabled?: boolean;
      callback?(): void;
    }
    const host = window.LiteGraph as typeof window.LiteGraph & {
      ContextMenu: new (
        values: (Entry | null)[],
        options: { title: string },
      ) => { root: HTMLElement; close(): void };
    };
    let invoked = 0;
    const menu = new host.ContextMenu(
      [
        {
          content: 'Available',
          callback() {
            invoked++;
          },
        },
        null,
        {
          content: 'Unavailable',
          disabled: true,
          callback() {
            invoked++;
          },
        },
      ],
      { title: 'Compatibility' },
    );
    try {
      const root = menu.root;
      const heading = root.querySelector<HTMLElement>('.litemenu-title');
      const action = root.querySelector<HTMLElement>(
        '.litemenu-entry:not(.disabled):not(.separator)',
      );
      const disabled = root.querySelector<HTMLElement>('.litemenu-entry.disabled');
      const separator = root.querySelector<HTMLElement>('.litemenu-entry.separator');
      if (!root.matches('.litecontextmenu') || !heading || !action || !disabled || !separator)
        throw new Error(
          'Expected a native LiteGraph root, title, action, disabled action and separator: ' +
            root.outerHTML.slice(0, 800),
        );
      const css = getComputedStyle(root);
      const appearance = {
        radius: css.borderRadius,
        padding: css.padding,
        color: css.color,
        background: css.backgroundColor,
        titleColor: getComputedStyle(heading).color,
        rowRadius: getComputedStyle(action).borderRadius,
        rowPadding: getComputedStyle(action).padding,
        disabledColor: getComputedStyle(disabled).color,
        separatorHeight: getComputedStyle(separator).height,
        separatorColor: getComputedStyle(separator).backgroundColor,
      };
      disabled.click();
      const disabledInert = invoked === 0 && root.isConnected;
      action.click();
      return { appearance, disabledInert, invoked, dismissed: !root.isConnected };
    } finally {
      if (menu.root.isConnected) menu.close();
    }
  });
}

test(
  'the classic LiteGraph menu retains framed row styling, disabled actions and unframed restoration',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    const before = await sampleClassicMenu(page, false);
    const framed = await sampleClassicMenu(page, true);
    const restored = await sampleClassicMenu(page, false);
    await info.attach('measured-host-state', {
      body: JSON.stringify({ before, framed, restored }),
      contentType: 'application/json',
    });
    await info.attach('measured-host-outcome', {
      body: JSON.stringify({
        framed,
        restoredNativeMenu: JSON.stringify(restored) === JSON.stringify(before),
        nativeAction: {
          disabledInert: before.disabledInert,
          invoked: before.invoked,
          dismissed: before.dismissed,
        },
      }),
      contentType: 'application/json',
    });
    expect(before).toMatchObject({ disabledInert: true, invoked: 1, dismissed: true });
    expect(restored).toEqual(before);
    expect(framed).toEqual({
      disabledInert: true,
      invoked: 1,
      dismissed: true,
      appearance: {
        radius: '4px',
        padding: '4px',
        color: 'rgb(214, 214, 214)',
        background: 'rgb(41, 41, 41)',
        titleColor: 'rgb(92, 92, 92)',
        disabledColor: 'rgb(92, 92, 92)',
        rowRadius: '4px',
        rowPadding: '0px 6px',
        separatorHeight: '1px',
        separatorColor: 'rgb(82, 82, 82)',
      },
    });
    expect(before.appearance).not.toEqual(framed.appearance);
  },
);

const otherMenuLooks = {
  photopro: {
    radius: '0px',
    padding: '2px 0px',
    color: 'rgb(17, 17, 17)',
    background: 'rgb(240, 240, 240)',
    titleColor: 'rgb(136, 136, 136)',
    disabledColor: 'rgb(136, 136, 136)',
    rowRadius: '0px',
    rowPadding: '0px 20px',
    separatorHeight: '1px',
    separatorColor: 'rgb(189, 189, 189)',
  },
  gimp: {
    radius: '3px',
    padding: '3px',
    color: 'rgb(220, 220, 220)',
    background: 'rgb(60, 60, 60)',
    titleColor: 'rgb(145, 145, 145)',
    disabledColor: 'rgb(145, 145, 145)',
    rowRadius: '2px',
    rowPadding: '3px 24px',
    separatorHeight: '1px',
    separatorColor: 'rgb(26, 26, 26)',
  },
} as const;

for (const look of ['photopro', 'gimp'] as const) {
  test(
    look + ' classic menu rows paint the authored palette and restore the original native look',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await setting(page, 'SugarCubes.Appearance.VisualStyle', look);
      const before = await sampleClassicMenu(page, false);
      const framed = await sampleClassicMenu(page, true);
      const released = await sampleClassicMenu(page, false);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ look, before, framed, released }),
      });
      expect
        .soft(
          framed,
          look + ' installed LiteGraph rows retain their authored paint and native actions',
        )
        .toEqual({
          appearance: otherMenuLooks[look],
          disabledInert: true,
          invoked: 1,
          dismissed: true,
        });
      expect(
        released,
        'Closing the ' + look + ' frame restores every native menu measurement and action',
      ).toEqual(before);
    },
  );
}
