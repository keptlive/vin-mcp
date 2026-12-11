import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as z from 'zod/v4';
import { validateVin } from './validate.mjs';

const maxBytes = 700 * 1024;
const maxEncoded = 4 * Math.ceil(maxBytes / 3);
const worker = fileURLToPath(new URL('../scripts/read-vin-photo.py', import.meta.url));
let active = 0;

export const imageDescription = 'Read the printed 17-character VIN from a cropped JPEG or PNG label. Send the image bytes as base64. OCR runs on this server, without a third-party vision API. Returns a checksum-matched VIN for visual confirmation, or requests a clearer crop.';
export const imageSchema = {
  image_base64: z.string().min(4).max(maxEncoded).describe('Raw base64 of a cropped JPEG or PNG, up to 700 KiB and 16 megapixels. Omit the data URL prefix.'),
};

const response = (value, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? {isError: true} : {}),
});

function recognize(bytes) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.platform === 'win32' ? 'python' : 'python3', [process.getuid?.() === 0 ? '-I' : '-E', worker], {
      timeout: 12000, maxBuffer: 64 * 1024, windowsHide: true,
      env: Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','LANG'].filter(k => process.env[k]).map(k => [k, process.env[k]])),
    }, (err, stdout) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(stdout)); } catch (parseError) { reject(parseError); }
    });
    child.stdin.on('error', () => {}); // The worker may exit early when its dependencies are missing.
    child.stdin.end(bytes);
  });
}

export async function readVinImage({image_base64}) {
  const bytes = Buffer.from(image_base64, 'base64');
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== image_base64)
    return response({error:'invalid_base64', hint:'Send a cropped JPEG or PNG encoded as standard base64.'}, true);
  if (active >= 2) return response({error:'reader_busy', hint:'Retry in a few seconds.'}, true);
  active++;
  try {
    const result = await recognize(bytes);
    if (result.error) return response(result, true);
    const vins = new Set();
    for (const line of result.lines) {
      // A printed VIN may include spaces or dashes. Never guess a letter from a similar digit.
      const words = line.toUpperCase().replace(/^\s*VIN\s*[:#-]?\s*/,'').match(/[A-Z0-9]+/g) || [];
      for (let i = 0; i < words.length; i++) {
        let candidate = '';
        for (let j = i; j < words.length && candidate.length < 17; j++) candidate += words[j];
        if (candidate.length === 17 && /[A-Z]/.test(candidate) && validateVin(candidate).valid) vins.add(candidate);
      }
    }
    if (vins.size === 1) return response({status:'read', vin:[...vins][0], checksum_valid:true, requires_visual_confirmation:true});
    return response({status:vins.size ? 'multiple_vins' : 'no_read', vin:null, hint:'Crop one printed VIN in good light and retry, or enter it manually.'});
  } catch {
    return response({error:'reader_unavailable', hint:'Check the server has Python 3, Pillow and Tesseract with English data. Retry with a smaller crop.'}, true);
  } finally { active--; }
}
