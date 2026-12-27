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
/** Capture the real page's extension diagnostics and require its completed startup. */
import { createHash } from 'node:crypto';
import { HANG_GUARD_MS, OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { expect, test as base, type Locator, type Page, type TestInfo } from '@playwright/test';
import { measuredBrowserPaths, measuredBrowserSources } from './BrowserSourceCoverage.js';
import {
  expectSugarLoaded,
  PAGE_LOAD_ATTEMPTS,
  SOCKETS_EXHAUSTED,
  waitForSugarSetup,
  watchBrowserStartup,
} from './BrowserStartup.js';
import { captureBrowserDiagnostics } from './BrowserDiagnostics.js';
import {
  declaredBrowserErrors,
  describeUnexpectedFailures,
  unexpectedBrowserFailures,
  type BrowserFailure,
} from './BrowserErrorGate.js';
import { waitForWorkflowRestore } from './NativeWorkflow.js';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { observePresentation, presentationQueries } from './PresentationProbes.js';
import path from 'node:path';

const SCREENSHOT = {
  animations: 'disabled',
  caret: 'hide',
  threshold: 0.15,
  maxDiffPixelRatio: 0.003,
} as const;

/**
 * Compare the mounted UI against its reviewed browser-specific image while retaining subsequent
 * interaction evidence.
 *
 * A reference may have a reviewed alternate, `<name>-alternate.png`, for a browser that draws the
 * same surface in one of two settled ways (Firefox places some glyphs a subpixel apart from run to
 * run). The surface passes when it matches either; a surface matching neither fails against the
 * primary reference, which keeps the failure's evidence under the reference's own name.
 */
export async function expectAppearance(
  surface: Locator,
  name: string,
  state = name,
): Promise<void> {
  await settlePaintedImages(surface);
  const alternate = `${name}-alternate.png`;
  if (
    !existsSync(base.info().snapshotPath(alternate, { kind: 'screenshot' })) ||
    !((await matchesQuietly(surface, name + '.png')) || (await matchesQuietly(surface, alternate)))
  )
    await expect.soft(surface).toHaveScreenshot(name + '.png', SCREENSHOT);
  await recordAppearance(surface, name, state);
}

/** Tell whether the surface matches one reference, leaving no failure or evidence when it does not. */
async function matchesQuietly(surface: Locator, reference: string): Promise<boolean> {
  const attachments = base.info().attachments;
  const kept = attachments.length;
  try {
    await expect(surface).toHaveScreenshot(reference, SCREENSHOT);
    return true;
  } catch {
    attachments.splice(kept);
    return false;
  }
}

/**
 * Wait for every CSS image the surface paints before its screenshot. A screenshot settles on two
 * identical frames, so an icon whose request is still in flight looks stable while missing.
 */
export async function settlePaintedImages(surface: Locator): Promise<void> {
  if ((await surface.count()) !== 1 || !(await surface.isVisible())) return;
  const failed = await surface.evaluate(async (root) => {
    const urls = new Set<string>();
    for (const element of [root, ...root.querySelectorAll('*')]) {
      const style = getComputedStyle(element);
      // Computed styles quote every url(), and a data URI may hold its own url(...) inside.
      for (const value of [
        style.backgroundImage,
        style.maskImage,
        style.getPropertyValue('-webkit-mask-image'),
      ])
        for (const match of value.matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g))
          urls.add(match[1]!.replace(/\\(.)/g, '$1'));
    }
    const failures = await Promise.all(
      Array.from(urls, async (url) => {
        const image = new Image();
        image.src = url;
        return image.decode().then(
          () => null,
          () => url,
        );
      }),
    );
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
    return failures.filter((url) => url !== null);
  });
  expect.soft(failed, 'Images the surface paints did not load').toEqual([]);
}

/** Record the same mounted surface as the golden image, including clipped legacy canvas captures. */
export async function recordAppearance(
  surface: Locator,
  name: string,
  state: string,
): Promise<void> {
  if (
    process.env.SUGAR_COMPAT_MEASURE &&
    (await surface.count()) === 1 &&
    (await surface.isVisible())
  ) {
    const info = base.info();
    const observed = await surface.evaluate(observePresentation, await presentationQueries());
    const directory = path.join(process.env.SUGAR_COMPAT_OUTPUT!, 'appearance');
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(
        directory,
        info.testId + '-' + encodeURIComponent(name) + '-' + encodeURIComponent(state) + '.json',
      ),
      JSON.stringify({
        scenario: info.title,
        browser: info.project.name,
        state,
        reference: name + '.png',
        observed,
      }),
    );
  }
}

/** Measure the literal selectors and CSS variables consumed by the installed pack in each scene. */
async function measurePresentation(page: Page, info: TestInfo): Promise<void> {
  const root = page.locator(':root');
  const queries = await presentationQueries();
  const observed = await root.evaluate(observePresentation, queries);
  // A startup resize can precede the observer that writes the new graph clip.
  // Resample just this property and retain the last mismatch as evidence.
  const clip = '--sc-output-graph-layer-clip';
  for (let frame = 0; frame < 12 && observed[clip]?.some((v) => v.includes('inset(')); frame++) {
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    const next = await root.evaluate(observePresentation, {
      selectors: [clip],
      productCssPrefixes: [],
    });
    if (next[clip]) observed[clip] = next[clip];
    else break;
  }
  const directory = path.join(process.env.SUGAR_COMPAT_OUTPUT!, 'presentation');
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, info.testId + '.json'),
    JSON.stringify({
      scenario: info.title,
      browser: info.project.name,
      observed,
    }),
  );
}

const asksForReleases = (url: URL): boolean =>
  url.pathname.endsWith('/releases') && url.searchParams.get('project') === 'comfyui';

const asksForFeatures = (url: URL): boolean => url.pathname === '/api/features';

/**
 * Answer what Comfy's page asks services outside the host, so their answers at the moment of a
 * run do not decide what a scenario can reach. The release service answers "no release": on a
 * host running exactly the newest release Comfy opens a "what's new" notice over the canvas. The
 * hosted rollout answers "nothing enabled": an enabled rollout replaces one native toolbar action
 * with another about a second after the page loads. The host's own feature list is not answered
 * here.
 */
async function withholdRemoteAnswers(page: Page, baseURL: string): Promise<void> {
  const context = page.context();
  const host = new URL(baseURL).origin;
  await context.unroute(asksForReleases);
  await context.route(asksForReleases, (route) => route.fulfill({ json: [] }));
  await context.unroute(asksForFeatures);
  await context.route(asksForFeatures, (route) =>
    new URL(route.request().url()).origin === host
      ? route.fallback()
      : route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } }),
  );
}

/** How the host page is opened and what an abandoned or failed load hands back. */
interface HostPageLoad {
  /** Receives what the page was waiting for when its last load failed. */
  recordFailure: (
    startup: ReturnType<ReturnType<typeof watchBrowserStartup>['state']>,
  ) => Promise<void>;
  /** Decides what the setup must have done; by default SugarCubes must have loaded. */
  setupEnded?: (page: Page, startup: ReturnType<typeof watchBrowserStartup>) => Promise<unknown>;
  /** Runs once a load abandoned for the shortage is gone, before the next load starts. */
  abandonLoad?: () => void;
}

/**
 * Load the host page until SugarCubes reports its setup, loading again when the machine ran out of
 * socket buffers. Before loading again the abandoned document is discarded, so what it still
 * raises is raised before `abandonLoad` and the next load is judged on its own.
 */
async function openHostPage(
  page: Page,
  baseURL: string,
  { recordFailure, setupEnded = expectSugarLoaded, abandonLoad }: HostPageLoad,
): Promise<void> {
  let shortageSeen = false;
  await withholdRemoteAnswers(page, baseURL);
  for (let attempt = 1; ; attempt += 1) {
    const startup = watchBrowserStartup(page, baseURL);
    try {
      const settled = (async () => {
        await page.goto('/', { waitUntil: 'domcontentloaded', timeout: OPERATION_HANG_GUARD_MS });
        await setupEnded(page, startup);
      })();
      const exhausted = await Promise.race([
        settled.then(() => false),
        startup.socketsExhausted.then(() => true),
      ]);
      if (exhausted) {
        settled.catch(() => undefined);
        throw new Error(SOCKETS_EXHAUSTED + ' while loading the host page');
      }
      return;
    } catch (error) {
      if (error instanceof Error && error.message.includes(SOCKETS_EXHAUSTED)) shortageSeen = true;
      // A document that failed for lack of buffers moves on to the browser's error page after
      // its load has already been abandoned, which interrupts the next attempt's load.
      if (
        attempt < PAGE_LOAD_ATTEMPTS &&
        error instanceof Error &&
        (error.message.includes(SOCKETS_EXHAUSTED) ||
          (shortageSeen && error.message.includes('is interrupted by another navigation')))
      ) {
        // The abandoned document may already be moving on to the browser's error page, which
        // interrupts this navigation too; either way it is gone once this settles.
        await page.goto('about:blank').catch(() => undefined);
        abandonLoad?.();
        continue;
      }
      await recordFailure(startup.state(error));
      throw error;
    } finally {
      startup.stop();
    }
  }
}

/** List measured sources separately from assertions that establish their intended behavior. */
async function record(info: TestInfo, runtime: string, observed: unknown): Promise<void> {
  const directory = path.join(process.env.SUGAR_COMPAT_OUTPUT!, 'source-coverage');
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, info.testId + '-' + runtime + '.json'),
    JSON.stringify({
      scenario: info.title,
      browser: info.project.name,
      runtime,
      observed,
    }),
  );
}

export const test = base.extend<
  { loaded: Page; backendMeasurement: void; hostScenarioReset: void },
  { hostUserBaseline: void }
>({
  // Comfy treats a never-opened installation as a first run: a blank graph and the Templates
  // dialog. The first page a host serves settles that, and the host keeps the resulting stored
  // files as the state every scenario starts from.
  hostUserBaseline: [
    async ({ browser }, use, worker) => {
      const context = await browser.newContext({ baseURL: worker.project.use.baseURL });
      try {
        const state = await context.request.get('/api/sugar-test-host/user-state');
        await expect(state).toBeOK();
        if (!((await state.json()) as { baseline: boolean }).baseline) {
          const page = await context.newPage();
          let startup: unknown = null;
          const firstPage: { serverError?: string } = {};
          // The first page settles Comfy's own first run, whether or not SugarCubes loads on this
          // host; a scenario that needs SugarCubes reports its failed setup itself. A host that
          // answers the page with a server error never starts Comfy's app, so there is no first
          // run to settle and the stored files stand as they are.
          await openHostPage(page, worker.project.use.baseURL!, {
            recordFailure: async (state) => {
              startup = state;
            },
            setupEnded: async (opened, watch) => {
              const setup = waitForSugarSetup(opened);
              // The page closes before a setup that a failed host never ends.
              setup.catch(() => undefined);
              const serverError = await Promise.race([
                setup.then(() => undefined),
                watch.serverError,
              ]);
              if (serverError !== undefined) firstPage.serverError = serverError;
            },
          }).catch((error: unknown) => {
            throw new Error(
              "The host's first page did not load: " +
                (error instanceof Error ? error.message : String(error)) +
                '\nPage startup: ' +
                JSON.stringify(startup),
              { cause: error },
            );
          });
          if (firstPage.serverError === undefined) await waitForWorkflowRestore(page);
          await page.close();
          await expect(
            await context.request.post('/api/sugar-test-host/user-state/baseline'),
          ).toBeOK();
        }
      } finally {
        await context.close();
      }
      await use();
    },
    // Each step's own guard ends before this one, so a stalled step reports what it waited on.
    { scope: 'worker', auto: true, timeout: HANG_GUARD_MS },
  ],
  // Jobs, settings and user files live on the host for its whole session; each scenario starts
  // from an idle queue and the baseline instead of whatever the previous scenario left.
  hostScenarioReset: [
    async ({ request }, use) => {
      // The host answers once its queue has drained and its memory is released, which a busy
      // host does late; a connection the host dropped still ends the wait.
      await expect(
        await request.post('/api/sugar-test-host/scenario/reset', {
          timeout: OPERATION_HANG_GUARD_MS,
        }),
      ).toBeOK();
      await use();
    },
    // The reset has its own budget: the time a busy host takes to settle is not the scenario's.
    { auto: true, timeout: OPERATION_HANG_GUARD_MS },
  ],
  backendMeasurement: [
    async ({ request }, use, info) => {
      if (!process.env.SUGAR_COMPAT_MEASURE) return use();
      // Comfy's worker can hold the interpreter while it collects memory after a job, which
      // delays every answer from the host; the measurement waits it out like the reset does.
      await expect(
        await request.post('/api/sugar-test-host/coverage/start', {
          timeout: OPERATION_HANG_GUARD_MS,
        }),
      ).toBeOK();
      try {
        await use();
      } finally {
        const result = await request.get('/api/sugar-test-host/coverage', {
          timeout: OPERATION_HANG_GUARD_MS,
        });
        await expect(result).toBeOK();
        await record(info, 'python', await result.json());
        await bindObservations(info);
      }
    },
    { auto: true, timeout: OPERATION_HANG_GUARD_MS },
  ],
  loaded: async ({ page, request, baseURL }, use, info) => {
    const measure = Boolean(process.env.SUGAR_COMPAT_MEASURE) && info.project.name === 'chromium';
    if (measure) await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const settings = await request.post('/api/settings', {
      data: {
        'SugarCubes.Appearance.VisualStyle': 'comfy',
        'SugarCubes.Appearance.SubstituteFrame': false,
        'SugarCubes.OutputCanvas.Visible': false,
        'Comfy.VueNodes.Enabled': true,
      },
    });
    await expect(settings).toBeOK();
    const diagnostics = captureBrowserDiagnostics(page);
    let failures: BrowserFailure[] = [];
    try {
      await openHostPage(page, baseURL!, {
        recordFailure: (startup) =>
          info.attach('measured-host-state', {
            body: JSON.stringify({ startup }),
            contentType: 'application/json',
          }),
        abandonLoad: () => diagnostics.abandonLoad(),
      });
      const fault = page.locator('meta[name="sugar-compatibility-fault"]');
      if (await fault.count()) {
        await page.evaluate(() => window.dispatchEvent(new Event('sugar-compatibility-arm')));
        await expect(
          fault,
          'The controlled host change is active before the scenario starts',
        ).toHaveAttribute('content', 'ready');
      }
      const templates = page
        .getByRole('dialog')
        .filter({ has: page.getByRole('heading', { name: 'Templates', exact: true }) });
      await page.addLocatorHandler(templates, async () => {
        await templates.getByRole('button', { name: 'Close dialog' }).click();
      });
      await use(page);
      if (process.env.SUGAR_COMPAT_MEASURE && !page.isClosed())
        await measurePresentation(page, info);
    } finally {
      failures = await diagnostics.attach(info);
      if (measure && !page.isClosed()) {
        const coverage = await page.coverage.stopJSCoverage();
        await record(info, 'javascript', measuredBrowserSources(coverage));
        await record(info, 'javascript-paths', measuredBrowserPaths(coverage));
      }
    }
    const unexpected = unexpectedBrowserFailures(failures, declaredBrowserErrors(info));
    expect(unexpected, describeUnexpectedFailures(unexpected)).toEqual([]);
  },
});

// Bind the raw observations to this case before Playwright transports the attachments.
async function bindObservations(info: TestInfo): Promise<void> {
  const measurements = info.attachments.filter(
    ({ name }) => name === 'measured-host-state' || name === 'measured-host-outcome',
  );
  const identity = [
    process.env.SUGAR_COMPAT_CORE,
    process.env.SUGAR_COMPAT_FRONTEND,
    info.title,
    info.project.name,
    measurements.map(({ name, body }) => [name, body?.toString('base64')]),
  ];
  await info.attach('observation-digest', {
    contentType: 'text/plain',
    body: createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
  });
}

export { expect };
