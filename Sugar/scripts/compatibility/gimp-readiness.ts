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
/** Build the GIMP readiness contract in CI and execute its native socket probe against a running host. */
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { nativeEnvironment } from '../gimp/NativeEnvironment.js';

/** With an endpoint, run only the installed-host test. Without one, run the local Rust fixtures. */
export async function runCompanionReadinessTests(endpoint?: string): Promise<string> {
  const args = ['+1.93.1', 'test', '--locked', '--test', 'companion_connection'];
  if (endpoint) args.push('--', '--ignored', '--exact', 'accepts_the_installed_comfy_host');
  const env = nativeEnvironment();
  // The companion's configured target directory is relative, and Cargo hands it to the MSVC linker
  // unresolved; a host's scratch folder deep enough then pushes build paths past 260 characters.
  env.CARGO_TARGET_DIR = fileURLToPath(new URL('../../build/gimp/native/', import.meta.url));
  if (endpoint) env.SUGAR_COMFY_URL = endpoint;
  const { stdout } = await promisify(execFile)('cargo', args, {
    cwd: new URL('../../integrations/gimp/companion/', import.meta.url),
    env,
    windowsHide: true,
  });
  return stdout;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(await runCompanionReadinessTests());
}
