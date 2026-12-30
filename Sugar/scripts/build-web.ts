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
/** Build and verify the committed ComfyUI JavaScript artifacts. */

import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { browserDependencyResolution } from './BrowserBuildEnvironment.js';
import { walkArtifactFiles, synchronizeWebArtifacts } from './WebArtifactSynchronization.js';
import { browserSharedModulePlugin, publishBrowserBundle } from './BrowserSharedModules.js';
import { deferBrowserCanvasModules } from './DeferredComfyModules.js';
import { assertDeployedModulesResolve } from './WebModuleResolution.js';

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const runtimeRoot = path.join(repositoryRoot, 'web');
const buildRoot = process.env.SUGARCUBES_WEB_BUILD_ROOT ?? path.join(repositoryRoot, '.generated');
if (!path.isAbsolute(buildRoot)) throw new Error('SUGARCUBES_WEB_BUILD_ROOT must be absolute.');
const generatedRoot = path.join(buildRoot, 'web');
if (path.resolve(generatedRoot) === runtimeRoot)
  throw new Error('Web staging must be separate from the runtime deployment tree.');
const staticRoot = path.join(repositoryRoot, 'frontend', 'static');

/** Compile authored TypeScript into the isolated staging directory. */
function compileTypeScript(): Promise<void> {
  const compilerPath = path.join(repositoryRoot, 'node_modules', 'typescript', 'bin', 'tsc');
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [compilerPath, '--project', 'tsconfig.web.json', '--outDir', generatedRoot],
      {
        cwd: repositoryRoot,
        stdio: 'inherit',
      },
    );
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`TypeScript web build exited with ${code}.`));
      }
    });
  });
}

/**
 * The largest image an ICO file holds, as the PNG it stores. The application icon is one file
 * shared by the native host and the page; the page shows its 256 px image.
 */
export function largestIconImage(ico: Buffer): Buffer {
  if (ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) throw new Error('Not an icon file.');
  let best: { size: number; start: number; length: number } | null = null;
  for (let index = 0; index < ico.readUInt16LE(4); index++) {
    const entry = 6 + index * 16;
    const size = ico.readUInt8(entry) || 256;
    if (!best || size > best.size)
      best = { size, start: ico.readUInt32LE(entry + 12), length: ico.readUInt32LE(entry + 8) };
  }
  const image = best ? ico.subarray(best.start, best.start + best.length) : null;
  if (!image || image.readUInt32BE(0) !== 0x89504e47)
    throw new Error('The icon holds no PNG image.');
  return Buffer.from(image);
}

/** Stage authored static frontend assets beside compiled JavaScript. */
function stageStaticAssets(): void {
  for (const source of walkArtifactFiles(staticRoot)) {
    const output = path.join(generatedRoot, path.relative(staticRoot, source));
    mkdirSync(path.dirname(output), { recursive: true });
    copyFileSync(source, output);
  }
  // The shared UI element icons are one copy, read by the native host and served to the page.
  const sharedIconsRoot = path.join(repositoryRoot, 'integrations', 'contracts', 'ui', 'icons');
  for (const source of walkArtifactFiles(sharedIconsRoot)) {
    // The icon file is the native host's; the page takes the image extracted from it below.
    if (source.endsWith('.ico')) continue;
    const output = path.join(
      generatedRoot,
      'icons',
      'shared',
      path.relative(sharedIconsRoot, source),
    );
    mkdirSync(path.dirname(output), { recursive: true });
    copyFileSync(source, output);
  }
  writeFileSync(
    path.join(generatedRoot, 'icons', 'shared', 'app-icon-256.png'),
    largestIconImage(readFileSync(path.join(sharedIconsRoot, 'app-icon.ico'))),
  );
  const noticesRoot = path.join(repositoryRoot, 'third_party');
  for (const source of walkArtifactFiles(noticesRoot)) {
    const output = path.join(generatedRoot, 'third_party', path.relative(noticesRoot, source));
    mkdirSync(path.dirname(output), { recursive: true });
    copyFileSync(source, output);
  }
}

/** Bundle Vue surfaces while preserving canonical shared-module identities across relocated chunks. */
async function bundleVueSurface(
  relativeRoots: string | readonly string[],
  sharedModules: readonly string[],
): Promise<void> {
  const sharedOwners = [
    ...sharedModules,
    'core/ClaimedKeys.js',
    'menus/MenuDispatcher.js',
    'surface/appearance/ThemeService.js',
    'surface/appearance/ControlFactory.js',
    'surface/appearance/VisualStyleBoundary.js',
    'surface/appearance/FluentThemeRuntime.js',
    'surface/appearance/SpectrumThemeRuntime.js',
    'surface/appearance/GimpThemeRuntime.js',
  ];
  const sourceRoot = path.join(repositoryRoot, 'frontend/comfyui/ui');
  const roots = typeof relativeRoots === 'string' ? [relativeRoots] : relativeRoots;
  const entries = roots
    .flatMap((root) => walkArtifactFiles(path.join(sourceRoot, root)))
    .filter((filePath) => filePath.endsWith('.ts'));
  if (entries.length > 0) {
    const outputRoot = path.join(
      generatedRoot,
      'comfyui/ui',
      typeof relativeRoots === 'string' ? relativeRoots : '',
    );
    const sharedRoot = path.join(generatedRoot, 'comfyui/ui');
    const result = await build({
      ...browserDependencyResolution,
      entryPoints: entries,
      outbase:
        typeof relativeRoots === 'string' ? path.join(sourceRoot, relativeRoots) : sourceRoot,
      outdir: outputRoot,
      bundle: true,
      splitting: true,
      loader: { '.txt': 'text' },
      external: ['/scripts/*'],
      plugins: [browserSharedModulePlugin(sourceRoot, sharedRoot, sharedOwners)],
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      legalComments: 'inline',
      define: {
        __VUE_OPTIONS_API__: 'false',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
        'process.env.NODE_ENV': '"production"',
      },
    });
    publishBrowserBundle(result.outputFiles, outputRoot, sharedRoot, sharedOwners);
  }
}

/** Build the complete browser deployment tree or verify its committed state. */
async function main(): Promise<void> {
  const checkOnly = process.argv.includes('--check');
  rmSync(generatedRoot, { force: true, recursive: true });
  await compileTypeScript();
  for (const source of walkArtifactFiles(path.join(generatedRoot, 'frontend'))) {
    const output = path.join(
      generatedRoot,
      path.relative(path.join(generatedRoot, 'frontend'), source),
    );
    mkdirSync(path.dirname(output), { recursive: true });
    copyFileSync(source, output);
  }
  rmSync(path.join(generatedRoot, 'frontend'), { recursive: true, force: true });
  rmSync(path.join(generatedRoot, 'integrations'), { recursive: true, force: true });
  const embeddedRoot = path.join(repositoryRoot, 'frontend/comfyui/ui/core/embedded');
  for (const runtime of walkArtifactFiles(embeddedRoot).filter((file) =>
    file.endsWith('Runtime.ts'),
  ))
    await build({
      entryPoints: [runtime],
      outfile: path.join(
        generatedRoot,
        'comfyui/ui/core/embedded',
        path.basename(runtime, '.ts') + '.js',
      ),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      legalComments: 'inline',
    });
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/surface/appearance/GimpThemeRuntime.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/surface/appearance/GimpThemeRuntime.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
    external: [
      '../../core/ControlPlacement.js',
      './NativeTabGroup.js',
      '../../menus/MenuDispatcher.js',
    ],
    define: {
      __VUE_OPTIONS_API__: 'false',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      'process.env.NODE_ENV': '"production"',
    },
  });
  // Comfy eagerly imports deployed modules; private Vue components belong only to their runtime bundle.
  for (const component of ['GimpControlComponents', 'GimpSpinScale'])
    rmSync(path.join(generatedRoot, `comfyui/ui/surface/appearance/${component}.js`));
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/surface/appearance/FluentThemeRuntime.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/surface/appearance/FluentThemeRuntime.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  await build({
    ...browserDependencyResolution,
    entryPoints: [path.join(repositoryRoot, 'frontend/comfyui/ui/menus/MenuControlRuntime.ts')],
    outfile: path.join(generatedRoot, 'comfyui/ui/menus/MenuControlRuntime.js'),
    external: [
      '../surface/appearance/SpectrumThemeRuntime.js',
      '../surface/appearance/VisualStyleBoundary.js',
    ],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/surface/appearance/SpectrumThemeRuntime.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/surface/appearance/SpectrumThemeRuntime.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  await bundleVueSurface('model_library/vue', [
    'model_library/ModelImagePresentation.js',
    'model_library/ModelVersionDialog.js',
    'model_library/ModelDetectorDialog.js',
    'menus/ContextMenu.js',
    'menus/FloatingSurface.js',
  ]);
  await bundleVueSurface('prompt_editor/runtime', [
    'model_library/ModelImagePresentation.js',
    'prompt_editor/PromptLoraCatalog.js',
    'menus/ContextMenu.js',
    'menus/FloatingSurface.js',
    'surface/appearance/ThemeService.js',
    'surface/appearance/ControlFactory.js',
  ]);
  // The prompt catalog, the search worker and the library-size rule reach SugarPrompt, bundled
  // privately into each.
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/prompt_editor/PromptLoraCatalog.ts'),
      path.join(repositoryRoot, 'frontend/comfyui/ui/model_library/ModelSearchWorker.ts'),
      path.join(repositoryRoot, 'frontend/comfyui/ui/model_library/LibraryScale.ts'),
    ],
    outbase: path.join(repositoryRoot, 'frontend/comfyui/ui'),
    outdir: path.join(generatedRoot, 'comfyui/ui'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // The finder and the prompt editor share SugarPrompt's search highlights, bundled privately.
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/search/presentation/SearchHighlightRanges.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/search/presentation/SearchHighlightRanges.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // Scene queueing splits prompts through SugarPrompt's scene parser, bundled privately.
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/execution/application/WorkflowScenePlan.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/execution/application/WorkflowScenePlan.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // Regional prompts read, name and colour regions through SugarPrompt, bundled privately with
  // one shared chunk so its parser loads once.
  const inputCanvasRoot = path.join(repositoryRoot, 'frontend/comfyui/ui/input_canvas');
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      'infrastructure/ComfyRegionalPrompts.ts',
      'domain/RegionalPromptNames.ts',
      'domain/MaskColorScheme.ts',
    ].map((entry) => path.join(inputCanvasRoot, entry)),
    outbase: inputCanvasRoot,
    outdir: path.join(generatedRoot, 'comfyui/ui/input_canvas'),
    external: ['../domain/RegionalPromptDemand.js'],
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // Wildcards are catalogued and resolved through SugarPrompt, bundled privately with one shared
  // chunk so its catalog and generation code load once.
  const wildcardsRoot = path.join(repositoryRoot, 'frontend/comfyui/ui/wildcards');
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      'application/WildcardLibrary.ts',
      'application/WildcardPromptResolution.ts',
      'domain/WildcardSource.ts',
    ].map((entry) => path.join(wildcardsRoot, entry)),
    outbase: wildcardsRoot,
    outdir: path.join(generatedRoot, 'comfyui/ui/wildcards'),
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // The page's prompt editor preferences keep their snapshot through SugarPrompt's preference
  // session, bundled privately. Nothing the editor engine checks by identity crosses this bundle.
  await build({
    ...browserDependencyResolution,
    entryPoints: [
      path.join(repositoryRoot, 'frontend/comfyui/ui/prompt_editor/PromptEditorPreferences.ts'),
    ],
    outfile: path.join(generatedRoot, 'comfyui/ui/prompt_editor/PromptEditorPreferences.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  // Plain fields consume the same command policy as the privately bundled prompt editor.
  await build({
    ...browserDependencyResolution,
    entryPoints: [path.join(repositoryRoot, 'frontend/comfyui/ui/menus/TextFieldEditMenu.ts')],
    outfile: path.join(generatedRoot, 'comfyui/ui/menus/TextFieldEditMenu.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
    external: ['./ContextMenu.js', './MenuDispatcher.js', '../core/*'],
  });
  rmSync(path.join(generatedRoot, 'sugarprompt'), { force: true, recursive: true });
  // The canvas editing chrome mounts beside the output overlay, so both share one Vue runtime.
  await bundleVueSurface(
    [
      'surface/stack/vue',
      'picker/vue',
      // The reorder gesture's Vue adapter is used by the stack and the cart, in their runtime.
      'interaction/reorder/vue',
      'output_canvas/presentation/vue',
      'canvas_editing/presentation',
    ],
    // Artwork resolves relative to its own module, so it keeps its canonical location.
    [
      'menus/ContextMenu.js',
      'menus/FloatingSurface.js',
      'canvas_editing/presentation/CanvasEditArtwork.js',
    ],
  );
  // Output transfers consume the canonical host contracts and image policy as private browser chunks.
  await build({
    entryPoints: [
      'OutputArtifactClient.ts',
      'BrowserRetainedOutputTransfer.ts',
      'BrowserImageRendition.ts',
      'OutputImageDimensions.ts',
    ].map((entry) => path.join(repositoryRoot, 'frontend/comfyui/ui/output_saving', entry)),
    outbase: path.join(repositoryRoot, 'frontend/comfyui/ui/output_saving'),
    outdir: path.join(generatedRoot, 'comfyui/ui/output_saving'),
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
  });
  deferBrowserCanvasModules(generatedRoot);
  stageStaticAssets();
  assertDeployedModulesResolve(generatedRoot);
  await synchronizeWebArtifacts(generatedRoot, runtimeRoot, checkOnly);
  console.log(checkOnly ? 'Web artifacts are current.' : 'Web artifacts updated.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
