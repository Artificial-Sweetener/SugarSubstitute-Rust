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
/** Check the installed private storage boundary against Comfy's ordinary user file listing. */
import { test, expect } from '../support/LiveComfy.js';

test('model credentials use the native private system directory outside the ordinary user file listing', async ({
  request,
}, info) => {
  const setup = await request.post('/api/sugar-test-host/private-store-sample');
  await expect(setup, 'The installed host can resolve its SugarCubes credential store').toBeOK();
  const sample: unknown = await setup.json();
  expect(
    sample,
    'SugarCubes binds its credential store under the installed private system-user directory',
  ).toMatchObject({
    matchesPrivateDirectory: true,
    directory: expect.stringMatching(/(^|\/)credentials$/),
    marker: expect.stringMatching(/^compatibility-witness-[a-f0-9]+\.txt$/),
  });
  if (
    !sample ||
    typeof sample !== 'object' ||
    !('marker' in sample) ||
    typeof sample.marker !== 'string'
  )
    throw Error('Missing private marker name');
  const marker = sample.marker;
  const publicMarker = 'public-' + marker;
  const publicUrl = '/api/userdata/' + encodeURIComponent(publicMarker);
  await expect(await request.post(publicUrl, { data: 'ordinary user scope witness' })).toBeOK();
  try {
    const listing = await request.get('/api/userdata', { params: { dir: '.', recurse: 'true' } });
    await expect(listing).toBeOK();
    const entries: unknown = await listing.json();
    if (!Array.isArray(entries) || !entries.every((entry: unknown) => typeof entry === 'string'))
      throw Error('Expected a list of native user file paths');
    const names = (entries as string[]).map((entry) => entry.split('/').pop());
    const observed = {
      publicVisible: names.includes(publicMarker),
      privateVisible: names.includes(marker),
    };
    await info.attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(
      observed,
      'The ordinary user listing includes its public witness and excludes the marker beside the credential store',
    ).toEqual({ publicVisible: true, privateVisible: false });
  } finally {
    await expect(await request.delete(publicUrl)).toBeOK();
  }
});
