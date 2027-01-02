// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
/**
 * The release workflows publish nothing unless publication is switched on.
 *
 * `release.yml` runs only when dispatched, and only its `authorize` job may decide to publish:
 * every job that holds write access or a secret depends on that decision. The decision script
 * itself is run here, with the inputs GitHub would give it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const WORKFLOWS = fileURLToPath(new URL('../../workflows/', import.meta.url));
const PUBLISH = "needs.authorize.outputs.publish == 'true'";

function workflow(name) {
  return parse(readFileSync(join(WORKFLOWS, name), 'utf8'));
}

/** Whether a job, its steps or its called workflow may write or read secrets. */
function privileged(job) {
  const text = JSON.stringify(job);
  return (
    Object.values(job.permissions ?? {}).includes('write') ||
    text.includes('secrets.') ||
    job.environment !== undefined ||
    (typeof job.uses === 'string' && job.uses !== './.github/workflows/release-tooling.yml')
  );
}

/**
 * Evaluate a job or step condition against mocked contexts.
 *
 * Covers what these workflows write: context paths, quoted strings, `==`, `!=`, `!`, `&&`, `||`,
 * parentheses and the functions below. A missing context value is the empty string, as on the
 * runner, and strings compare without regard to case.
 */
function evaluate(expression, contexts) {
  const tokens = String(expression).match(/'(?:[^']|'')*'|&&|\|\||[!=]=|[()!,]|[\w.-]+/g) ?? [];
  let at = 0;
  const truthy = (value) => value !== '' && value !== false && value !== undefined;
  const functions = {
    always: () => true,
    cancelled: () => contexts.cancelled === true,
    format: (text, ...values) => text.replace(/\{(\d+)\}/g, (_, index) => values[Number(index)]),
    startsWith: (text, prefix) => String(text).toLowerCase().startsWith(prefix.toLowerCase()),
  };
  const lookup = (path) => path.split('.').reduce((value, key) => value?.[key], contexts) ?? '';
  function primary() {
    const token = tokens[at++];
    if (token === '(') {
      const value = either();
      at++;
      return value;
    }
    if (token === '!') return !truthy(primary());
    if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
    if (tokens[at] !== '(') return lookup(token);
    assert.ok(token in functions, `Unsupported function ${token}`);
    at++;
    const given = [];
    while (tokens[at] !== ')') {
      given.push(either());
      if (tokens[at] === ',') at++;
    }
    at++;
    return functions[token](...given);
  }
  function comparison() {
    const left = primary();
    if (tokens[at] !== '==' && tokens[at] !== '!=') return left;
    const equal = tokens[at++] === '==';
    return (String(left).toLowerCase() === String(primary()).toLowerCase()) === equal;
  }
  function both() {
    let value = comparison();
    while (tokens[at] === '&&') {
      at++;
      const right = comparison();
      value = truthy(value) ? right : value;
    }
    return value;
  }
  function either() {
    let value = both();
    while (tokens[at] === '||') {
      at++;
      const right = both();
      value = truthy(value) ? value : right;
    }
    return value;
  }
  const value = either();
  assert.equal(at, tokens.length, `Unread condition: ${expression}`);
  return value;
}

/** Fill each `${{ }}` of a workflow value from the mocked contexts. */
function render(text, contexts) {
  return text.replace(/\$\{\{(.*?)\}\}/g, (_, expression) =>
    String(evaluate(expression, contexts)),
  );
}

describe('release workflow', () => {
  const release = workflow('release.yml');
  let folder;
  before(() => {
    folder = mkdtempSync(join(tmpdir(), 'release-workflow-'));
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  /** Run the authorize script as the runner would and return its exit status and outputs. */
  function authorize(env) {
    const output = join(folder, `output-${Math.random().toString(16).slice(2)}`);
    writeFileSync(output, '');
    const [step] = release.jobs.authorize.steps;
    const result = spawnSync('bash', ['-e', '-c', step.run], {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env },
      encoding: 'utf8',
    });
    return { status: result.status, output: readFileSync(output, 'utf8'), log: result.stdout };
  }

  it('runs only when dispatched, as a dry run unless asked otherwise', () => {
    assert.deepEqual(Object.keys(release.on), ['workflow_dispatch']);
    assert.equal(release.on.workflow_dispatch.inputs.dry_run.default, 'true');
    assert.deepEqual(release.permissions, { contents: 'read' });
    assert.deepEqual(release.jobs.authorize.steps[0].env, {
      DRY_RUN: '${{ inputs.dry_run }}',
      RELEASES_ENABLED: '${{ vars.RELEASES_ENABLED }}',
      REF: '${{ github.ref }}',
    });
  });

  it('publishes only when asked, on main, with RELEASES_ENABLED exactly "true"', () => {
    const main = 'refs/heads/main';
    for (const env of [
      { DRY_RUN: 'true', RELEASES_ENABLED: 'true', REF: main },
      { DRY_RUN: 'true', REF: main },
      { DRY_RUN: '', REF: main },
    ]) {
      assert.deepEqual(authorize(env), {
        status: 0,
        output: 'publish=false\n',
        log: 'Dry run: nothing is published.\n',
      });
    }
    for (const env of [
      { DRY_RUN: 'false', REF: main },
      { DRY_RUN: 'false', RELEASES_ENABLED: '', REF: main },
      { DRY_RUN: 'false', RELEASES_ENABLED: 'TRUE', REF: main },
      { DRY_RUN: 'false', RELEASES_ENABLED: 'yes', REF: main },
      { DRY_RUN: 'false', RELEASES_ENABLED: 'true', REF: 'refs/heads/lane/release' },
    ]) {
      const outcome = authorize(env);
      assert.notEqual(outcome.status, 0, JSON.stringify(env));
      assert.equal(outcome.output, '', JSON.stringify(env));
    }
    assert.deepEqual(authorize({ DRY_RUN: 'false', RELEASES_ENABLED: 'true', REF: main }), {
      status: 0,
      output: 'publish=true\n',
      log: '',
    });
  });

  it('lets only jobs behind the publication decision write, use secrets or call other workflows', () => {
    const privilegedJobs = Object.entries(release.jobs).filter(([, job]) => privileged(job));
    assert.deepEqual(privilegedJobs.map(([name]) => name).sort(), [
      'substitute',
      'substitute-installer',
      'substitute-update-repository',
      'substitute-update-targets',
      'substitute-verify',
      'sugarcubes',
      'sugarcubes-compatibility',
    ]);
    for (const [name, job] of privilegedJobs) {
      assert.ok([job.needs].flat().includes('authorize'), name);
      assert.ok(String(job.if).includes(PUBLISH), name);
    }
    assert.ok(!privileged(release.jobs.authorize));
    assert.ok(!privileged(release.jobs.tooling));
  });

  it('publishes SugarCubes only after the full compatibility matrix passes on its commit', () => {
    const qualify = release.jobs['sugarcubes-compatibility'];
    assert.equal(qualify.uses, './.github/workflows/sugar-upstream-compatibility.yml');
    assert.ok(String(qualify.if).includes("needs.tooling.outputs.sugarcubes_release == 'true'"));
    const sugarcubes = release.jobs.sugarcubes;
    assert.ok(sugarcubes.needs.includes('sugarcubes-compatibility'));
    assert.ok(String(sugarcubes.if).includes("needs.sugarcubes-compatibility.result == 'success'"));
    const compatibility = parse(
      readFileSync(join(WORKFLOWS, 'sugar-upstream-compatibility.yml'), 'utf8'),
    );
    assert.ok('workflow_call' in compatibility.on);
  });

  it('requires the planned pack to ship before tagging and packaging the desktop release', () => {
    const pack = release.jobs.sugarcubes;
    const desktop = release.jobs.substitute;
    const targets = release.jobs['substitute-update-targets'];
    assert.ok(desktop.needs.includes('sugarcubes'));
    assert.equal(pack.outputs.version, '${{ steps.release.outputs.version }}');
    assert.equal(pack.outputs.released, '${{ steps.release.outputs.released }}');
    const condition = desktop.if.replace(/\s+/g, ' ');
    assert.ok(condition.includes("needs.tooling.outputs.sugarcubes_blocked == ''"));
    assert.ok(
      condition.endsWith(
        "((needs.tooling.outputs.sugarcubes_release == 'false' && needs.sugarcubes.result == 'skipped') || " +
          "(needs.tooling.outputs.sugarcubes_release == 'true' && needs.sugarcubes.result == 'success' && " +
          "needs.sugarcubes.outputs.released == 'true' && needs.sugarcubes.outputs.version != '' && " +
          'needs.sugarcubes.outputs.version == needs.tooling.outputs.sugarcubes_version))',
      ),
    );
    const check = desktop.steps.find((step) => step.id === 'pack');
    assert.ok(
      desktop.steps.indexOf(check) < desktop.steps.findIndex((step) => step.id === 'release'),
    );
    assert.equal(check.env.PLANNED, '${{ needs.tooling.outputs.sugarcubes_version }}');
    assert.match(check.run, /bundled_sugarcubes\.py Sugar\/pyproject\.toml "\$PLANNED"/);
    assert.equal(desktop.outputs.pack_version, '${{ steps.pack.outputs.version }}');
    const download = targets.steps.find((step) => step.env?.PACK_VERSION);
    assert.equal(download.env.PACK_VERSION, '${{ needs.substitute.outputs.pack_version }}');
    assert.match(download.run, /bundled_sugarcubes\.py Sugar\/pyproject\.toml "\$PACK_VERSION"/);
  });

  it('checks the carried pack against the released commit before tagging the desktop release', () => {
    const desktop = release.jobs.substitute;
    const carried = desktop.steps.find((step) => String(step.run).includes('carried_contract.py'));
    assert.ok(carried, 'the desktop release checks the archive its package carries');
    const at = desktop.steps.indexOf(carried);
    assert.ok(desktop.steps.findIndex((step) => step.id === 'pack') < at);
    assert.ok(at < desktop.steps.findIndex((step) => step.id === 'release'));
    assert.equal(carried.env.VERSION, '${{ steps.pack.outputs.version }}');
    assert.match(carried.run, /gh release download "sugarcubes-v\$VERSION"/);
    assert.match(
      carried.run,
      /carried_contract\.py "\$RUNNER_TEMP\/carried\/SugarCubes-\$VERSION\.zip" Sugar\/integrations\/contracts$/m,
    );
  });

  it('passes the publication switch to every real release, which checks it again', () => {
    for (const name of ['sugarcubes', 'substitute']) {
      const step = release.jobs[name].steps.find((entry) => entry.name === 'Release');
      assert.match(step.run, /^node \.github\/release\/release\.mjs release \w+$/);
      assert.equal(step.env.RELEASES_ENABLED, '${{ vars.RELEASES_ENABLED }}');
    }
    const registry = release.jobs.sugarcubes.steps.find((entry) =>
      String(entry.run).includes('sugarcubes_registry.py publish'),
    );
    assert.match(registry.if, /vars\.RELEASES_ENABLED == 'true'/);
    // The registry upload needs its own switch as well, so a repository can release on GitHub alone.
    assert.match(registry.if, /vars\.COMFY_REGISTRY_ENABLED == 'true'/);
  });

  it('signs each SugarSubstitute release into the update repository, behind the root', () => {
    const substitute = release.jobs.substitute;
    const step = substitute.steps.find((entry) => entry.name === 'Release');
    for (const output of ['released', 'version', 'tag']) {
      assert.equal(substitute.outputs[output], `\${{ steps.${step.id}.outputs.${output} }}`);
    }

    const targets = release.jobs['substitute-update-targets'];
    assert.deepEqual(targets.needs, ['authorize', 'substitute']);
    assert.ok(String(targets.if).includes(PUBLISH));
    assert.ok(String(targets.if).includes("needs.substitute.outputs.released == 'true'"));
    assert.equal(targets.environment, 'release');
    assert.deepEqual(targets.permissions, { contents: 'read' });
    const names = targets.steps.map((entry) => entry.name);
    const checkout = targets.steps[0];
    assert.equal(checkout.with.ref, '${{ needs.substitute.outputs.tag }}');
    assert.equal(checkout.with['persist-credentials'], false);
    const root = targets.steps.find((entry) => entry.name.startsWith('Require the trusted root'));
    assert.equal(names.indexOf(root.name), 1, 'the root is required before anything is built');
    const gate = (...present) => {
      const folder = mkdtempSync(join(tmpdir(), 'release-root-'));
      try {
        for (const name of present) {
          writeFileSync(join(folder, name), '{}');
        }
        return spawnSync('bash', ['-e', '-c', root.run], {
          cwd: folder,
          env: { PATH: process.env.PATH, TRUSTED_ROOT: 'root.json', RELEASE_ANCHOR: 'anchor.bin' },
          encoding: 'utf8',
        }).status;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    };
    assert.notEqual(gate(), 0);
    assert.notEqual(gate('root.json'), 0);
    assert.notEqual(gate('anchor.bin'), 0);
    assert.equal(gate('root.json', 'anchor.bin'), 0);
    assert.equal(targets.env.TRUSTED_ROOT, '.github/update-repository/root.json');
    assert.equal(targets.env.RELEASE_ANCHOR, 'Substitute/installer/release/release-anchor.bin');

    const distribution = targets.steps.find((entry) =>
      String(entry.run).includes('release/update-distribution.mjs'),
    );
    assert.match(distribution.run, /SUGARSUBSTITUTE_UPDATE_DISTRIBUTION=\$distribution/);
    const build = targets.steps.find((entry) =>
      String(entry.run).includes('release/build-application.mjs'),
    );
    assert.equal(build.shell, 'pwsh');
    assert.match(build.run, /build-application\.mjs \$application release windows-x86_64/);
    assert.match(build.run, /SUGARSUBSTITUTE_RELEASE_ANCHOR/);
    assert.match(build.run, /extract_source\.py[\s\S]*prepare_source\.py[\s\S]*build_native\.py/);
    assert.match(build.run, /Microsoft\.VisualStudio\.Product\.Enterprise/);
    const sign = targets.steps.find((entry) => String(entry.run).includes('sign-release.mjs'));
    const assemble = targets.steps.find((entry) => String(entry.run).includes('package.mjs'));
    // The package carries SugarCubes as its released archive, never the source folder.
    const cubes = targets.steps.find((entry) => String(entry.run).includes('SUGARCUBES_ARCHIVE='));
    assert.match(cubes.run, /gh release download "sugarcubes-v\$version"/);
    assert.match(cubes.run, /--pattern "SugarCubes-\$version\.zip"/);
    assert.ok(names.indexOf(cubes.name) < names.indexOf(assemble.name));
    assert.match(
      assemble.run,
      /package\.mjs "\$RUNNER_TEMP\/signed" "\$SUGARCUBES_ARCHIVE" "\$bundle"/,
    );
    assert.match(assemble.run, /RELEASE_BUNDLE=\$bundle/);
    assert.match(assemble.run, />\s*"\$RUNNER_TEMP\/bundle\.json"/);
    const describe = targets.steps.find((entry) => String(entry.run).includes('" offer '));
    const order = [distribution, build, sign, assemble, describe].map((entry) =>
      names.indexOf(entry.name),
    );
    assert.deepEqual(
      [...order].sort((a, b) => a - b),
      order,
    );
    // Only the signing step holds the release manifest key; build scripts never see it.
    for (const entry of targets.steps) {
      assert.equal(JSON.stringify(entry).includes('secrets.'), entry === sign, entry.name);
    }
    assert.deepEqual(sign.env, { RELEASE_MANIFEST_KEY: '${{ secrets.RELEASE_MANIFEST_KEY }}' });
    assert.match(describe.run, /seal\.mjs --update "\$RELEASE_BUNDLE"/);
    assert.match(describe.run, /--version "\$VERSION"/);
    assert.equal(targets.env.VERSION, '${{ needs.substitute.outputs.version }}');
    const upload = targets.steps.at(-1);
    assert.match(upload.uses, /^actions\/upload-artifact@/);
    assert.equal(upload.with['if-no-files-found'], 'error');

    const signing = release.jobs['substitute-update-repository'];
    assert.deepEqual(signing.needs, ['authorize', 'substitute-update-targets']);
    assert.ok(String(signing.if).includes(PUBLISH));
    assert.ok(String(signing.if).includes("needs.substitute-update-targets.result == 'success'"));
    assert.equal(signing.uses, './.github/workflows/substitute-update-repository.yml');
    assert.deepEqual(signing.with, { operation: 'release', targets_artifact: upload.with.name });
    assert.equal(signing.secrets, 'inherit');
  });

  it('builds and attaches the installer once the update repository publishes the release', () => {
    const installer = release.jobs['substitute-installer'];
    assert.deepEqual(installer.needs, ['authorize', 'substitute', 'substitute-update-repository']);
    assert.ok(String(installer.if).includes(PUBLISH));
    assert.ok(
      String(installer.if).includes("needs.substitute-update-repository.result == 'success'"),
    );
    assert.equal(installer.uses, './.github/workflows/substitute-installer.yml');
    assert.deepEqual(installer.with, { version: '${{ needs.substitute.outputs.version }}' });
    assert.deepEqual(installer.permissions, { contents: 'write' });
    assert.equal(installer.secrets, undefined);
  });
});

describe('compatibility workflow', () => {
  const compatibility = workflow('sugar-upstream-compatibility.yml');
  const release = workflow('release.yml');
  const { discover, qualify, preview, diagnose } = compatibility.jobs;
  const step = (id) => discover.steps.find((each) => each.id === id);
  let folder;
  before(() => {
    folder = mkdtempSync(join(tmpdir(), 'compatibility-workflow-'));
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  const MAIN = 'refs/heads/main';
  /** The contexts GitHub gives a run of this workflow, for each way it starts. */
  function github(event_name, { ref = MAIN, schedule = '', before = 'a'.repeat(40) } = {}) {
    return {
      event_name,
      ref,
      token: '',
      event: { schedule, before, repository: { default_branch: 'main' } },
    };
  }
  const STARTS = {
    release: { github: github('workflow_dispatch'), inputs: { fresh: true } },
    dispatch: { github: github('workflow_dispatch'), inputs: { fresh: false, watch: false } },
    watch: { github: github('workflow_dispatch'), inputs: { fresh: false, watch: true } },
    sample: { github: github('schedule', { schedule: '43 5 * * *' }), inputs: {} },
    weekly: { github: github('schedule', { schedule: '43 6 * * 0' }), inputs: {} },
    push: { github: github('push'), inputs: {} },
    'pull request': {
      github: github('pull_request', { ref: 'refs/pull/7/merge' }),
      inputs: {},
    },
  };

  /** Run a step's script as the runner would, with its `env` rendered from the contexts. */
  function run(script, env, contexts, prelude = '') {
    const rendered = Object.fromEntries(
      Object.entries(env).map(([name, value]) => [name, render(String(value), contexts)]),
    );
    const result = spawnSync('bash', ['-e', '-c', prelude + script], {
      env: {
        PATH: process.env.PATH,
        ...compatibility.env,
        GITHUB_EVENT_NAME: contexts.github.event_name,
        GITHUB_REPOSITORY: 'owner/repository',
        GITHUB_SHA: 'b'.repeat(40),
        GITHUB_RUN_ID: '1',
        ...rendered,
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  }

  /** Decide the reuse mode and return it with the arguments the planner is started with. */
  function plan(start, { selection = false } = {}) {
    const contexts = STARTS[start];
    const temp = mkdtempSync(join(folder, 'runner-'));
    const output = join(temp, 'output');
    const files = { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(temp, 'summary') };
    writeFileSync(output, '');
    run(step('mode').run, { ...step('mode').env, ...files }, contexts);
    const mode = Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    );
    if (selection) {
      mkdirSync(join(temp, 'selection'));
      writeFileSync(join(temp, 'selection', 'selection.json'), '{}');
    }
    const started = join(temp, 'arguments');
    run(
      step('releases').run,
      { ...step('releases').env, ...files, RUNNER_TEMP: temp, STARTED: started },
      { ...contexts, steps: { mode: { outputs: mode } } },
      'python() { printf "%s\\n" "$@" > "$STARTED"; }\n',
    );
    const [script, ...options] = readFileSync(started, 'utf8').trim().split('\n');
    assert.equal(script, '.github/compatibility/releases.py');
    return { mode, options: options.filter((each) => each.startsWith('--')) };
  }

  it('qualifies a release afresh and reuses kept evidence only for the watch and a trusted push', () => {
    assert.equal(compatibility.on.workflow_call.inputs.fresh.default, true);
    assert.equal(release.jobs['sugarcubes-compatibility'].with, undefined);
    const planned = Object.fromEntries(
      Object.keys(STARTS).map((start) => [start, plan(start).options.slice(1).join(' ')]),
    );
    assert.deepEqual(planned, {
      release: '--drilled --marks',
      dispatch: '--reuse --drilled --marks',
      watch: '--reuse --marks',
      sample: '--reuse --sample --marks',
      weekly: '--marks',
      push: '--reuse --drilled --marks',
      'pull request': '--drilled',
    });
    assert.equal(plan('release').mode.reuse, 'false');
    assert.equal(plan('weekly').mode.reuse, 'false');
    assert.deepEqual(plan('push', { selection: true }).options, [
      '--github-output',
      '--selection',
      '--reuse',
      '--drilled',
      '--marks',
    ]);
  });

  /** Which jobs run for a start, given what the discover job published. */
  function scheduled(start, outputs) {
    const contexts = { ...STARTS[start], needs: { discover: { result: 'success', outputs } } };
    return Object.entries(compatibility.jobs)
      .filter(([name, job]) => name !== 'discover' && evaluate(job.if, contexts))
      .map(([name]) => name);
  }

  it('judges a full run in the trusted report and a change in its preview', () => {
    const pending = { cached: 'false', host_proof: '', pending: 'true' };
    for (const start of ['release', 'dispatch', 'watch', 'sample', 'weekly']) {
      assert.deepEqual(
        scheduled(start, pending),
        ['browser-plan', 'qualify', 'first_alert', 'diagnose'],
        start,
      );
    }
    for (const start of ['push', 'pull request']) {
      assert.deepEqual(
        scheduled(start, { ...pending, host_proof: 'required' }),
        ['browser-plan', 'qualify', 'preview'],
        start,
      );
    }
    // Every job recalled from kept evidence: the report still judges it.
    assert.deepEqual(scheduled('watch', { ...pending, pending: 'false' }), [
      'browser-plan',
      'diagnose',
    ]);
    // A failed discovery leaves no outputs, and the trusted report still runs to say so.
    assert.ok(scheduled('release', {}).includes('diagnose'));
  });

  it('skips a completed comparison only for an incremental watch', () => {
    assert.equal(compatibility.on.workflow_call.inputs.watch, undefined);
    assert.equal(compatibility.on.workflow_dispatch.inputs.watch.default, false);
    for (const start of ['release', 'dispatch', 'watch', 'sample', 'weekly']) {
      for (const complete of ['true', 'false', '']) {
        const cached = render(discover.outputs.cached, {
          ...STARTS[start],
          steps: { releases: { outputs: { complete } } },
        });
        const jobs = scheduled(start, { cached, pending: 'false' });
        const skip = start === 'watch' && complete === 'true';
        assert.deepEqual(jobs, skip ? [] : ['browser-plan', 'diagnose'], `${start}: ${complete}`);
      }
    }
  });

  it('runs no host and reports nothing for a change that selects no host proof', () => {
    for (const start of ['push', 'pull request']) {
      for (const pending of ['false', 'true']) {
        assert.deepEqual(
          scheduled(start, { cached: 'false', host_proof: 'none', pending }),
          [],
          start,
        );
      }
    }
  });

  it('fails the comparison job on every verdict but Compatible', () => {
    assert.equal(qualify.strategy['fail-fast'], false);
    for (const job of [preview, diagnose]) {
      assert.equal(job['continue-on-error'], undefined);
      const judged = job.steps.find((each) => each.id === 'result');
      assert.equal(judged.if, 'always() && !cancelled()');
      assert.equal(judged['continue-on-error'], undefined);
      assert.ok(
        judged.run.includes(
          'python .github/compatibility/report.py --browser-artifacts --shard-artifacts raw-shards --matrix "$MATRIX" --evidence evidence',
        ),
      );
      const last = job.steps.at(-1);
      assert.equal(last.run, 'exit 1');
      const fails = (outputs) => {
        const steps = { result: { outcome: 'success', outputs } };
        if (job === diagnose) steps.comparison_artifact = { outcome: 'success' };
        return evaluate(last.if, { steps });
      };
      assert.equal(fails({ failed: 'true', verdict: 'Incompatible', complete: 'true' }), true);
      assert.equal(fails({ failed: 'true', verdict: 'Inconclusive', complete: 'false' }), true);
      assert.equal(fails({ failed: 'false', verdict: 'Compatible', complete: 'true' }), false);
    }
  });

  it('blocks publication when a compatible report or its evidence is incomplete', () => {
    const gate = diagnose.steps.at(-1);
    const compatible = { failed: 'false', verdict: 'Compatible', complete: 'true' };
    const result = { outcome: 'success', outputs: compatible };
    const artifact = { outcome: 'success' };
    const blocks = (report, evidence) =>
      evaluate(gate.if, { steps: { result: report, comparison_artifact: evidence } });
    assert.equal(blocks(result, artifact), false);
    for (const outcome of ['failure', 'skipped', 'cancelled', '']) {
      assert.equal(blocks({ ...result, outcome }, artifact), true);
      assert.equal(blocks(result, { outcome }), true);
    }
    for (const field of Object.keys(compatible)) {
      const outputs = { ...compatible };
      delete outputs[field];
      assert.equal(blocks({ ...result, outputs }, artifact), true, field);
    }
  });

  it('records proven jobs only for a judged run that may mark them', () => {
    for (const job of [preview, diagnose]) {
      const records = job.steps.filter((each) => JSON.stringify(each).includes('proven-jobs'));
      assert.equal(records.length, 2);
      for (const record of records) {
        const runs = (outcome, marks) =>
          evaluate(record.if, {
            steps: { result: { outcome } },
            needs: { discover: { outputs: { marks } } },
          });
        assert.equal(runs('success', 'true'), true);
        assert.equal(runs('failure', 'true'), false);
        assert.equal(runs('success', 'false'), false);
        assert.equal(runs('success', ''), false);
      }
    }
  });

  it('publishes SugarCubes for no compatibility result but success', () => {
    const publishing = release.jobs.sugarcubes;
    const [stop] = publishing.steps;
    assert.ok(stop.run.trim().endsWith('exit 1'));
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      for (const blocked of ['', 'SugarCubes has no baseline']) {
        const contexts = {
          needs: {
            authorize: { outputs: { publish: 'true' } },
            tooling: { outputs: { sugarcubes_blocked: blocked } },
            'sugarcubes-compatibility': { result },
          },
        };
        const stops = evaluate(stop.if, contexts);
        const publishes = evaluate(publishing.if, contexts) && !stops;
        assert.equal(publishes, result === 'success' && blocked === '', `${result} ${blocked}`);
      }
    }
    const dry = {
      needs: {
        authorize: { outputs: { publish: 'false' } },
        tooling: { outputs: { sugarcubes_blocked: '' } },
        'sugarcubes-compatibility': { result: 'success' },
      },
    };
    assert.equal(evaluate(publishing.if, dry), false);
  });
});

describe('SugarSubstitute verification workflow', () => {
  const verification = workflow('substitute-verify.yml');
  const release = workflow('release.yml');
  const { verify, focused } = verification.jobs;
  /** The folders outside `Substitute/` whose files the workspace compiles or tests against. */
  const consumed = [
    ...readFileSync(
      new URL('../../../Substitute/governance/monorepo/components.toml', import.meta.url),
      'utf8',
    ).matchAll(/^root = "(.+)"$/gm),
  ].map(([, root]) => root);

  it('runs the whole native gate for a change to the workspace or to anything it consumes', () => {
    assert.ok(consumed.includes('Sugar/integrations/contracts'));
    for (const trigger of ['push', 'pull_request']) {
      const { paths } = verification.on[trigger];
      for (const root of ['Substitute', ...consumed]) {
        assert.ok(paths.includes(`${root}/**`), `${trigger} leaves out ${root}`);
      }
      assert.deepEqual(
        paths.filter((path) => path.startsWith('!')),
        ['!**/*.md'],
        trigger,
      );
    }
    assert.deepEqual(verify.strategy.matrix.os, ['windows-2022', 'ubuntu-24.04', 'macos-15']);
    assert.ok(verify.steps.some((step) => /^\s*cargo xtask verify$/m.test(step.run ?? '')));
    const runs = (job, github) => Boolean(evaluate(job.if, { github, inputs: {} }));
    const main = { event_name: 'push', ref: 'refs/heads/main' };
    assert.ok(runs(verify, main));
    assert.ok(runs(verify, { event_name: 'pull_request', ref: 'refs/pull/7/merge' }));
    assert.ok(!runs(focused, main), 'a focused selection never stands in for main');
    assert.ok(!runs(verify, { event_name: 'push', ref: 'refs/heads/lane/canvas' }));
  });

  it('releases SugarSubstitute only from the sources its verification passed on', () => {
    const gate = release.jobs['substitute-verify'];
    assert.equal(gate.uses, './.github/workflows/substitute-verify.yml');
    assert.ok('workflow_call' in verification.on);
    assert.ok(String(gate.if).includes("needs.tooling.outputs.substitute_release == 'true'"));
    // Called by the dispatched release, the full verification runs and the focused one does not.
    const called = { github: { event_name: 'workflow_dispatch', ref: 'refs/heads/main' } };
    assert.ok(evaluate(verify.if, { ...called, inputs: {} }));
    assert.ok(!evaluate(focused.if, { ...called, inputs: {} }));

    const publishing = release.jobs.substitute;
    assert.ok(publishing.needs.includes('substitute-verify'));
    const [stop] = publishing.steps;
    assert.ok(stop.run.trim().endsWith('exit 1'));
    const contexts = (publish, result, blocked) => ({
      needs: {
        authorize: { outputs: { publish } },
        tooling: {
          result: 'success',
          outputs: {
            substitute_release: blocked === '' ? 'true' : 'false',
            substitute_blocked: blocked,
            sugarcubes_release: 'false',
            sugarcubes_blocked: '',
          },
        },
        sugarcubes: { result: 'skipped' },
        'substitute-verify': { result },
      },
    });
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      for (const blocked of ['', 'SugarSubstitute has no baseline']) {
        const given = contexts('true', result, blocked);
        const publishes = Boolean(evaluate(publishing.if, given)) && !evaluate(stop.if, given);
        assert.equal(publishes, result === 'success' && blocked === '', `${result} ${blocked}`);
      }
    }
    assert.ok(!evaluate(publishing.if, contexts('false', 'success', '')));

    const guard = publishing.steps.find(
      (step) => step.name === 'Require the verified SugarSubstitute sources',
    );
    const guardAt = publishing.steps.indexOf(guard);
    assert.ok(guardAt > 0 && guardAt < publishing.steps.findIndex((step) => step.id === 'release'));
    assert.equal(guard.env.VERIFIED, '${{ github.sha }}');
    const [, guarded] = guard.run.match(/if ! git diff --quiet "\$VERIFIED" HEAD -- (.+); then/);
    assert.deepEqual(guarded.split(' ').sort(), ['Substitute', ...consumed].sort());
    assert.match(guard.run, /exit 1/);
  });
});

describe('installer workflow', () => {
  const installer = workflow('substitute-installer.yml');
  const release = workflow('release.yml');

  function authorize(env) {
    const folder = mkdtempSync(join(tmpdir(), 'installer-workflow-'));
    try {
      const output = join(folder, 'output');
      writeFileSync(output, '');
      const [step] = installer.jobs.authorize.steps;
      const result = spawnSync('bash', ['-e', '-c', step.run], {
        env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env },
        encoding: 'utf8',
      });
      return { status: result.status, output: readFileSync(output, 'utf8') };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  it('publishes only a plain released version while RELEASES_ENABLED is exactly "true"', () => {
    assert.deepEqual(Object.keys(installer.on).sort(), ['workflow_call', 'workflow_dispatch']);
    for (const trigger of Object.values(installer.on)) {
      assert.deepEqual(Object.keys(trigger.inputs), ['version']);
      assert.equal(trigger.inputs.version.required, true);
    }
    assert.equal(installer.env.VERSION, '${{ inputs.version }}');
    assert.deepEqual(authorize({ VERSION: '0.2.0', RELEASES_ENABLED: 'true' }), {
      status: 0,
      output: 'publish=true\n',
    });
    for (const env of [
      { VERSION: '0.2.0' },
      { VERSION: '0.2.0', RELEASES_ENABLED: 'TRUE' },
      { VERSION: '0.2', RELEASES_ENABLED: 'true' },
      { VERSION: 'v0.2.0', RELEASES_ENABLED: 'true' },
      { VERSION: '0.2.0-rc.1', RELEASES_ENABLED: 'true' },
      { VERSION: '0.2.0\n1.0.0', RELEASES_ENABLED: 'true' },
      { VERSION: '0.02.0', RELEASES_ENABLED: 'true' },
      { VERSION: '', RELEASES_ENABLED: 'true' },
    ]) {
      const outcome = authorize(env);
      assert.notEqual(outcome.status, 0, JSON.stringify(env));
      assert.equal(outcome.output, '', JSON.stringify(env));
    }
  });

  it('reads no secret and lets only the publishing job write', () => {
    assert.deepEqual(installer.permissions, { contents: 'read' });
    assert.ok(!JSON.stringify(installer).includes('secrets.'));
    const privilegedJobs = Object.entries(installer.jobs).filter(([, job]) => privileged(job));
    assert.deepEqual(
      privilegedJobs.map(([name]) => name),
      ['publish'],
    );
    const { build, publish } = installer.jobs;
    assert.equal(build.needs, 'authorize');
    assert.equal(build.if, PUBLISH);
    assert.deepEqual(publish.needs, ['authorize', 'build']);
    assert.equal(publish.if, PUBLISH);
    assert.deepEqual(publish.permissions, { contents: 'write' });
  });

  it('compiles the published signed state into the setup program and attaches its package', () => {
    const steps = installer.jobs.build.steps;
    const names = steps.map((entry) => entry.name);
    const checkout = steps[0];
    assert.equal(checkout.with.ref, 'substitute-v${{ inputs.version }}');
    assert.equal(checkout.with['persist-credentials'], false);
    assert.equal(
      names.indexOf('Require the trusted root and release anchor installations ship with'),
      1,
    );
    const step = (text) => steps.find((entry) => String(entry.run).includes(text));
    const metadata = step('REPOSITORY=$repository');
    assert.match(
      metadata.run,
      /gh release download "\$UPDATE_REPOSITORY_RELEASE"[\s\S]*--pattern '\*\.json'/,
    );
    const download = step('published-release.mjs package');
    assert.match(download.run, /--pattern "\$name"/);
    const distributions = step('published-release.mjs distribution');
    assert.match(distributions.run, /SUGARSUBSTITUTE_SETUP_DISTRIBUTION=\$setup/);
    assert.match(distributions.run, /update-distribution\.mjs "\$update"/);
    assert.match(distributions.run, /SUGARSUBSTITUTE_UPDATE_DISTRIBUTION=\$update/);
    const build = step('release/build-setup.mjs');
    assert.equal(build.shell, 'pwsh');
    assert.match(build.run, /build-setup\.mjs \$setup release \$env:PLATFORM \$reader/);
    const attach = step('seal.mjs --attach');
    assert.match(attach.run, /SugarSubstitute-Setup-\$VERSION\.exe/);
    assert.match(attach.run, /"\$attached" != "\$compiled"/);
    const order = [metadata, download, distributions, build, attach].map((entry) =>
      names.indexOf(entry.name),
    );
    assert.deepEqual(
      [...order].sort((a, b) => a - b),
      order,
    );
    const upload = steps.at(-1);
    assert.match(upload.uses, /^actions\/upload-artifact@/);
    assert.equal(upload.with['if-no-files-found'], 'error');

    const publish = installer.jobs.publish.steps;
    assert.equal(publish[0].with.name, upload.with.name);
    assert.match(publish.at(-1).run, /gh release upload "substitute-v\$VERSION" "\$file"/);
    assert.match(publish.at(-1).run, /"\$recorded" != "\$expected"/);
  });

  it('builds in the same environment as the application of the release it installs', () => {
    const application = release.jobs['substitute-update-targets'];
    const applicationBuild = application.steps.find((entry) =>
      String(entry.run).includes('release/build-application.mjs'),
    );
    const setupBuild = installer.jobs.build.steps.find((entry) =>
      String(entry.run).includes('release/build-setup.mjs'),
    );
    const shared = [
      "$instance = & $vswhere -version '[17.0,18.0)' -products Microsoft.VisualStudio.Product.Enterprise -property installationPath",
      "$reader = Join-Path $instance 'VC\\Tools\\Llvm\\x64\\bin\\llvm-readobj.exe'",
      'Enter-VsDevShell -VsInstallPath $instance -SkipAutomaticLocation -DevCmdArguments "-arch=x64 -host_arch=x64 -winsdk=$env:WINDOWS_SDK" | Out-Null',
      '$env:SUGAR_COMMITTED_PARSER_LIB = $parser',
      '$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = (Get-Command link.exe).Source',
      "$env:CARGO_TARGET_DIR = Join-Path $env:RUNNER_TEMP 'target'",
      '$env:SUGARSUBSTITUTE_RELEASE_ANCHOR = Join-Path $env:GITHUB_WORKSPACE $env:RELEASE_ANCHOR',
    ];
    for (const line of shared) {
      assert.ok(applicationBuild.run.includes(line), `application build: ${line}`);
      assert.ok(setupBuild.run.includes(line), `setup build: ${line}`);
    }
    for (const name of ['TRUSTED_ROOT', 'RELEASE_ANCHOR', 'WINDOWS_SDK']) {
      assert.equal(installer.env[name], application.env[name], name);
    }
    assert.equal(installer.env.NODE_VERSION, release.env.NODE_VERSION);
    assert.equal(installer.jobs.build['runs-on'], application['runs-on']);
  });
});

describe('release tooling workflow', () => {
  const tooling = workflow('release-tooling.yml');

  it('holds read access only and no secrets', () => {
    assert.deepEqual(tooling.permissions, { contents: 'read' });
    for (const job of Object.values(tooling.jobs)) {
      assert.equal(privileged(job), false);
      const checkout = job.steps.find((step) => String(step.uses).startsWith('actions/checkout'));
      assert.equal(checkout.with['persist-credentials'], false);
      assert.equal(checkout.with['fetch-depth'], 0);
    }
  });

  it('dry-runs every due component and requires the version the plan predicted', () => {
    const step = tooling.jobs.tooling.steps.find((entry) =>
      String(entry.run).includes('--dry-run'),
    );
    assert.equal(step.shell, 'bash');
    assert.match(step.run, /grep -qx "version=\$\{!version_var\}"/);
  });
});

describe('update repository workflow', () => {
  const update = workflow('substitute-update-repository.yml');
  let folder;
  before(() => {
    folder = mkdtempSync(join(tmpdir(), 'update-workflow-'));
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  function authorize(env) {
    const output = join(folder, `output-${Math.random().toString(16).slice(2)}`);
    writeFileSync(output, '');
    const [step] = update.jobs.authorize.steps;
    const result = spawnSync('bash', ['-e', '-c', step.run], {
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        MONTHLY_SCHEDULE: update.env.MONTHLY_SCHEDULE,
        ...env,
      },
      encoding: 'utf8',
    });
    return { status: result.status, output: readFileSync(output, 'utf8') };
  }

  it('re-signs the timestamp daily and every role monthly', () => {
    assert.deepEqual(
      update.on.schedule.map((entry) => entry.cron),
      ['17 3 * * *', update.env.MONTHLY_SCHEDULE],
    );
    assert.match(update.env.MONTHLY_SCHEDULE, /^\d+ \d+ 1 \* \*$/);
    const daily = { EVENT: 'schedule', SCHEDULE: '17 3 * * *', RELEASES_ENABLED: 'true' };
    assert.deepEqual(authorize(daily), {
      status: 0,
      output: 'operation=refresh-timestamp\npublish=true\n',
    });
    assert.deepEqual(authorize({ ...daily, SCHEDULE: update.env.MONTHLY_SCHEDULE }), {
      status: 0,
      output: 'operation=resign\npublish=true\n',
    });
    assert.deepEqual(
      authorize({ EVENT: 'workflow_call', REQUESTED: 'release', RELEASES_ENABLED: 'true' }),
      { status: 0, output: 'operation=release\npublish=true\n' },
    );
    assert.notEqual(
      authorize({ EVENT: 'workflow_dispatch', REQUESTED: 'delete', RELEASES_ENABLED: 'true' })
        .status,
      0,
    );
  });

  it('signs nothing while RELEASES_ENABLED is not "true"', () => {
    assert.deepEqual(authorize({ EVENT: 'schedule', SCHEDULE: '17 3 * * *' }), {
      status: 0,
      output: 'operation=refresh-timestamp\npublish=false\n',
    });
    for (const RELEASES_ENABLED of ['', 'TRUE', 'false']) {
      assert.notEqual(
        authorize({ EVENT: 'workflow_dispatch', REQUESTED: 'resign', RELEASES_ENABLED }).status,
        0,
      );
    }
    assert.deepEqual(update.permissions, { contents: 'read' });
    const privilegedJobs = Object.entries(update.jobs).filter(([, job]) => privileged(job));
    assert.deepEqual(
      privilegedJobs.map(([name]) => name),
      ['sign'],
    );
    assert.equal(update.jobs.sign.needs, 'authorize');
    assert.equal(update.jobs.sign.if, PUBLISH);
    // Every signing key lives in the one protected environment the key ceremony fills.
    assert.equal(update.jobs.sign.environment, 'release');
  });

  it('verifies against the shipped root and uploads the timestamp last', () => {
    const steps = update.jobs.sign.steps;
    const sign = steps.find((step) => step.name === 'Sign and verify');
    assert.match(sign.run, /--trusted-root "\$TRUSTED"/);
    assert.match(sign.run, /--written "\$RUNNER_TEMP\/written\.txt"/);
    const names = steps.map((step) => step.name);
    assert.ok(
      names.indexOf('Verify as an installation that trusted the published state') <
        names.indexOf(
          'Publish packages, then metadata, descriptors and the timestamp in signing order',
        ),
    );
    const publish = steps.at(-1).run;
    assert.ok(publish.indexOf('timestamp.json" ]') < publish.indexOf('upload "$file"'));
  });
});
