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
/** Build the multipart request consumed by Comfy's native input-image uploader. */
export function comfyInputImageUpload(
  image: Blob,
  filename: string,
  subfolder: string,
  policy: 'stage-source' | 'replace-project-mask',
): [path: string, init: RequestInit] {
  const form = new FormData();
  form.append('image', image, filename);
  const fields =
    policy === 'stage-source'
      ? { type: 'input', subfolder, overwrite: 'false' }
      : { subfolder, type: 'input', overwrite: 'true' };
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return [
    policy === 'stage-source' ? '/api/upload/image' : '/upload/image',
    {
      method: 'POST',
      body: form,
      ...(policy === 'stage-source' ? { signal: AbortSignal.timeout(30000) } : {}),
    },
  ];
}
