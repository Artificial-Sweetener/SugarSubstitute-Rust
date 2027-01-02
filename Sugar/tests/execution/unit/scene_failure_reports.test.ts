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
/** Check grouping, late delivery and isolation without submitting a job. */
import {
  SceneFailureReports,
  type SceneFailureReport,
} from '../../../frontend/comfyui/ui/execution/application/SceneFailureReports.js';
import type { WorkflowSceneRun } from '../../../frontend/comfyui/ui/execution/domain/WorkflowScene.js';

const run = (id: string): WorkflowSceneRun => ({
  id,
  scenes: ['Dawn', 'Dusk', 'Night'].map((title, order) => ({
    key: title.toLowerCase(),
    title,
    order,
  })),
});
const problem = { message: 'Bad shape', kind: 'ValueError', node: 'Sampler', trace: 'Node stack' };

test('replays count once, equal causes share a group and distinct scenes keep their job details', () => {
  const shown: SceneFailureReport[] = [];
  const reports = new SceneFailureReports((report) => {
    shown.push(report);
  });
  const first = run('A');
  reports.failed({ run: first, key: 'night' }, '3', problem);
  reports.failed({ run: first, key: 'night' }, '3', problem);
  reports.failed({ run: first, key: 'dawn' }, '1', { ...problem, trace: 'Earlier stack' });
  reports.failed({ run: first, key: 'dusk' }, '2', { ...problem, kind: 'TypeError' });
  expect(shown).toHaveLength(3);
  expect(new Set(shown).size).toBe(1);
  expect(shown[0]?.failed).toBe(3);
  const groups = [...shown[0]!.causes.values()];
  expect(groups).toHaveLength(2);
  expect(groups[0]?.entries).toMatchObject([
    { title: 'Night', job: '3', trace: 'Node stack' },
    { title: 'Dawn', job: '1', trace: 'Earlier stack' },
  ]);
});

test('a refusal and a late failure of an earlier job update the same report, even across reconstructed copies', () => {
  const shown: SceneFailureReport[] = [];
  const reports = new SceneFailureReports((report) => {
    shown.push(report);
  });
  reports.stopped({ run: run('A'), key: 'dusk' }, 1, 3, problem);
  reports.failed({ run: run('A'), key: 'dawn' }, '1', problem);
  expect(shown[0]).toBe(shown[1]);
  expect(shown[1]).toMatchObject({
    total: 3,
    failed: 1,
    submission: { confirmed: 1, title: 'Dusk', message: 'Bad shape' },
  });
});

test('a dismissed run stays silent while a second run with the same titles and cause remains live', () => {
  const shown: SceneFailureReport[] = [];
  const reports = new SceneFailureReports((report) => {
    shown.push(report);
  });
  const first = run('A');
  const other = run('B');
  reports.failed({ run: first, key: 'night' }, '3', problem);
  reports.failed({ run: other, key: 'night' }, '4', problem);
  reports.dismiss(shown[0]!);
  reports.failed({ run: first, key: 'dawn' }, '5', problem);
  reports.failed({ run: run('A'), key: 'dusk' }, '7', problem);
  reports.stopped({ run: run('A'), key: 'dusk' }, 2, 3, problem);
  reports.failed({ run: other, key: 'dawn' }, '6', problem);
  expect(shown).toHaveLength(3);
  expect(shown[0]?.failed).toBe(1);
  expect(shown[1]).toBe(shown[2]);
  expect(shown[2]?.failed).toBe(2);
});

test.each(['submission', 'execution'])(
  'a failed display keeps the %s fallback until the notice is visible',
  (stage) => {
    const shown: SceneFailureReport[] = [];
    let available = false;
    const reports = new SceneFailureReports((report) => {
      if (!available) throw new Error('No notification surface');
      shown.push(report);
    });
    const deliver = () => {
      const member = { run: run('A'), key: 'dusk' };
      if (stage === 'submission') reports.stopped(member, 1, 3, problem);
      else reports.failed(member, '2', problem);
    };
    expect(deliver).toThrow('No notification surface');
    expect(deliver).toThrow('No notification surface');
    available = true;
    deliver();
    deliver();
    expect(shown).toHaveLength(1);
    expect(shown[0]?.failed).toBe(stage === 'execution' ? 1 : 0);
    expect(shown[0]?.submission?.title).toBe(stage === 'submission' ? 'Dusk' : undefined);
  },
);

test('a single chosen scene reports only the one job the user asked for', () => {
  const shown: SceneFailureReport[] = [];
  const reports = new SceneFailureReports((report) => {
    shown.push(report);
  });
  const first = run('A');
  reports.planned(first, 1);
  reports.failed({ run: run('A'), key: 'night' }, '7', problem);
  expect(shown[0]).toMatchObject({ total: 1, failed: 1 });
});
