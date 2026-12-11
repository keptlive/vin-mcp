import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { readVinImage } from '../lib/vin-image.mjs';

const unpack = r => JSON.parse(r.content[0].text);
test('rejects malformed base64 before invoking the reader', async () => {
  assert.equal(unpack(await readVinImage({image_base64:'@@=='})).error, 'invalid_base64');
});
test('reads a printed VIN and refuses to choose between two VINs', async t => {
  try {
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-E','-c','import PIL']);
    execFileSync('tesseract', ['--version']);
  } catch { t.skip('Install Python, Pillow and Tesseract for OCR integration tests'); return; }
  for (const [name, status, vin] of [
    ['accord-label.jpg', 'read', '1HGCM82633A004352'],
    ['two-labels.png', 'multiple_vins', null],
    ['unreadable.png', 'no_read', null],
  ]) {
    const photo = await readFile(new URL('./fixtures/' + name, import.meta.url));
    const result = unpack(await readVinImage({image_base64:photo.toString('base64')}));
    assert.equal(result.status, status, JSON.stringify(result));
    assert.equal(result.vin, vin);
  }
  const invalid = unpack(await readVinImage({image_base64:Buffer.from('Not a photo').toString('base64')}));
  assert.equal(invalid.error,'invalid_image');
});
