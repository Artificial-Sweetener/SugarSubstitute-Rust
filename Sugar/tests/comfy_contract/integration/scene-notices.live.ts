//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Prove which failures the host presents and which the scene run owns. */
import { expect, test } from '../support/LiveComfy.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';
import { command, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import {
  sceneHistory,
  sceneQueueRoute,
  sceneWorkflow,
  submittedScenes,
} from '../support/SceneWorkflow.js';
import {
  quiet,
  sceneNotice,
  watchSceneNotices,
  watchQueueBanners,
} from '../support/SceneNotices.js';

const script = (patterns: readonly string[]) =>
  patterns.map((text, index) => '**Take ' + String(index + 1) + '\n' + text).join('\n\n');

test(
  'a scene failure before its HTTP reply stays dismissed for the rest of that run',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await sceneWorkflow(page, [script(['[', '(', '[']), 'Shared'], { regex: true });
    const notices = await watchSceneNotices(page);
    const sent = submittedScenes(page);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let replied = false;
    await page.route(
      '**' + sceneQueueRoute,
      async (route) => {
        const response = await route.fetch();
        await hold;
        replied = true;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const run = command(page, 'Comfy.QueuePrompt');
    const notice = sceneNotice(page);
    try {
      await expect(notice).toContainText('1 of 3 scenes failed');
      await expect(notice).toContainText('Take 1');
      expect(sent.ids).toHaveLength(1);
      expect((await notices()).errors).toEqual(sent.ids);
      expect(replied).toBe(false);
      await notice.getByRole('button', { name: 'Dismiss' }).click();
      await expect(notice).toHaveCount(0);
    } finally {
      release();
      await run;
    }
    sent.stop();
    expect(sent.ids).toHaveLength(3);
    await sceneHistory(request, sent.ids);
    await expect.poll(async () => (await notices()).errors).toEqual(sent.ids);
    const after = await notices();
    expect(after.mounts).toEqual({ ...quiet, notices: 1 });
    await expect(notice).toHaveCount(0);
    await observeInstalledBehavior(
      info,
      { ids: sent.ids, after },
      { jobs: after.errors.length, notices: after.mounts.notices, visible: await notice.count() },
    );
  },
);

test(
  'a refused submission and earlier failed jobs update one open scene report',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await setting(page, 'Comfy.RightSidePanel.ShowErrorsTab', false);
    const reason = 'Third submission refused <b>validation</b>';
    expectBrowserError(info, reason);
    await sceneWorkflow(page, [script(['[', '[', '[', '['])], { regex: true });
    const notices = await watchSceneNotices(page);
    const sent = submittedScenes(page);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let attempt = 0;
    await page.route('**' + sceneQueueRoute, async (route) => {
      if (++attempt !== 3) return route.fallback();
      await hold;
      await route.fulfill({
        status: 400,
        json: {
          accepted: false,
          error: { type: 'refused', message: reason, details: '' },
          node_errors: {},
        },
      });
    });
    const run = command(page, 'Comfy.QueuePrompt');
    const notice = sceneNotice(page);
    const dialog = page.getByRole('dialog', { name: 'Scene failures' });
    try {
      await expect(notice).toContainText('2 of 4 scenes failed');
      expect((await notices()).mounts).toEqual({ ...quiet, notices: 1 });
      await notice.getByRole('button', { name: 'Details' }).press('Enter');
      await expect(dialog.locator('li')).toHaveCount(2);
      await dialog.locator('summary').first().click();
    } finally {
      release();
      await run;
    }
    sent.stop();
    expect(sent.ids).toHaveLength(3);
    await sceneHistory(request, sent.ids.slice(0, 2));
    await expect(dialog).toContainText('Submission stopped at Take 3');
    await expect(dialog).toContainText(reason);
    await expect(dialog.locator('b')).toHaveCount(0);
    await expect(dialog.locator('details[open] code')).toHaveText('Job ' + sent.ids[0]);
    await page.keyboard.press('Escape');
    await expect(notice.getByRole('button', { name: 'Details' })).toBeFocused();
    await expect(notice).toContainText('2 of 4 scenes confirmed');
    await expect(notice).toContainText('2 of 4 scenes failed');
    const after = await notices();
    expect(after.mounts).toEqual({ ...quiet, notices: 1, dialogs: 1 });
    expect(after.errors).toEqual(sent.ids.slice(0, 2));
    await observeInstalledBehavior(
      info,
      { ids: sent.ids, after },
      {
        attempts: attempt,
        reported: after.errors.length,
        notices: after.mounts.notices,
        dialogs: after.mounts.dialogs,
      },
    );
  },
);

test(
  'one scene notice groups a hundred real failures and keeps every job accessible',
  {
    tag: '@browser',
  },
  async ({ loaded: page, request }, info) => {
    await setting(page, 'Comfy.RightSidePanel.ShowErrorsTab', true);
    const patterns = Array.from({ length: 100 }, (_, index) => (index % 4 ? '[' : '('));
    await sceneWorkflow(page, [script(patterns), 'Shared'], { regex: true });
    const notices = await watchSceneNotices(page);
    const readBanners = await watchQueueBanners(page);
    const sent = submittedScenes(page);
    await command(page, 'Comfy.QueuePrompt');
    sent.stop();
    expect(sent.ids).toHaveLength(100);
    const history = await sceneHistory(request, sent.ids);
    expect(history.every((row) => row.status.messages.at(-1)?.[0] === 'execution_error')).toBe(
      true,
    );
    await expect.poll(async () => (await notices()).errors.length).toBe(100);
    await expect(
      page.locator('[data-testid="queue-notification-banner"]').filter({ hasText: /queu/i }),
    ).toHaveCount(0);
    const beforeDetails = { ...(await notices()), banners: await readBanners() };
    expect(beforeDetails.errors).toEqual(sent.ids);
    expect(beforeDetails.mounts).toEqual({ ...quiet, notices: 1 });
    expect(
      beforeDetails.banners.filter((banner) => banner.visible && /fail/i.test(banner.text)),
    ).toEqual([]);
    expect(
      beforeDetails.banners.some((banner) => banner.visible && /queu/i.test(banner.text)),
    ).toBe(true);
    const notice = sceneNotice(page);
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText('100 of 100 scenes failed');
    await notice.getByRole('button', { name: 'Details' }).click();
    const details = page.getByRole('dialog', { name: 'Scene failures' });
    await expect(details).toBeVisible();
    const causes = details.locator('section');
    await expect(causes).toHaveCount(2);
    const groups = await causes.evaluateAll((elements) =>
      elements.map((group) =>
        [...group.querySelectorAll('li')].map((row) => ({
          title: row.querySelector('summary')?.textContent,
          job: row.querySelector('code')?.textContent,
        })),
      ),
    );
    const expected = sent.ids.map((id, index) => ({
      title: 'Take ' + String(index + 1),
      job: 'Job ' + id,
    }));
    expect(groups).toEqual([
      expected.filter((_, index) => index % 4 === 0),
      expected.filter((_, index) => index % 4 !== 0),
    ]);
    await expect(details).toContainText('RegexReplace');
    const first = causes.first().locator('details').first();
    await first.locator('summary').click();
    await expect(first.locator('code')).toHaveText('Job ' + sent.ids[0]);
    await expect(first.locator('pre')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(notice.getByRole('button', { name: 'Details' })).toBeFocused();
    await notice.getByRole('button', { name: 'Dismiss' }).click();
    await expect(notice).toHaveCount(0);
    await observeInstalledBehavior(
      info,
      { ...beforeDetails, ids: sent.ids },
      {
        ...beforeDetails.mounts,
        jobs: history.length,
        counts: groups.map((group) => group.length),
      },
    );
  },
);

test(
  'the host still presents ordinary failures with a scene notice on screen',
  {
    tag: '@browser',
  },
  async ({ loaded: page, request }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await setting(page, 'Comfy.RightSidePanel.ShowErrorsTab', false);
    await sceneWorkflow(page, [script(['[', '['])], { regex: true });
    const notices = await watchSceneNotices(page);
    const sent = submittedScenes(page);
    await command(page, 'Comfy.QueuePrompt');
    expect(sent.ids).toHaveLength(2);
    await sceneHistory(request, sent.ids);
    await expect.poll(async () => (await notices()).errors.length).toBe(2);
    const before = await notices();
    expect(before.mounts).toEqual({ ...quiet, notices: 1 });
    await expect(sceneNotice(page)).toContainText('2 of 2 scenes failed');
    await sceneWorkflow(page, ['['], { regex: true });
    await command(page, 'Comfy.QueuePrompt');
    sent.stop();
    expect(sent.ids).toHaveLength(3);
    const history = await sceneHistory(request, sent.ids);
    expect(history.at(-1)?.status.messages.at(-1)?.[0]).toBe('execution_error');
    const native = page.getByRole('dialog').filter({ hasText: 'RegexReplace' });
    await expect(native).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(native).toBeHidden();
    await expect(sceneNotice(page)).toContainText('2 of 2 scenes failed');
    const after = await notices();
    expect(after.errors).toEqual(sent.ids);
    expect(after.mounts.dialogs).toBeGreaterThan(0);
    await observeInstalledBehavior(
      info,
      { before, after },
      {
        notices: after.mounts.notices,
        ordinary: after.mounts.dialogs > 0,
      },
    );
  },
);
