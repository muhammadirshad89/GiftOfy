// Image validation + client-side optimisation for blog uploads (admin only).
import { IMAGE_BUCKET, IMAGE_MAX_BYTES, IMAGE_MAX_WIDTH, IMAGE_TYPES } from './constants.js';

/** Sniffs the real format from the first bytes (the file's declared type and name can be faked). */
export function sniffImageType(bytes) {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

/** @returns {Promise<string>} '' when the file is acceptable, otherwise a message for the admin */
export async function validateImageFile(file) {
  if (!file) return 'Choose an image first.';
  if (!IMAGE_TYPES.includes(file.type)) return 'Use a JPEG, PNG or WebP image.';
  if (file.size > IMAGE_MAX_BYTES) return `That image is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${IMAGE_MAX_BYTES / 1048576} MB.`;
  if (file.size === 0) return 'That file is empty.';
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const real = sniffImageType(head);
  if (!real) return 'That file is not a valid JPEG, PNG or WebP image.';
  if (real !== file.type) return 'The file contents do not match its type.';
  return '';
}

/** Downsizes to at most IMAGE_MAX_WIDTH wide and re-encodes as WebP when the browser can; otherwise returns the original. */
export async function prepareImage(file) {
  const original = { blob: file, contentType: file.type, width: null, height: null };
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return original;
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, IMAGE_MAX_WIDTH / bmp.width);
    const width = Math.round(bmp.width * scale);
    const height = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ...original, width: bmp.width, height: bmp.height };
    ctx.drawImage(bmp, 0, 0, width, height);
    if (bmp.close) bmp.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!blob || blob.type !== 'image/webp') return { ...original, width, height };
    return { blob, contentType: 'image/webp', width, height };
  } catch { return original; }
}

export const extFor = (contentType) => ({ 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[contentType] || 'img');

/** Path of an object in our configured public bucket, or null for foreign/invalid URLs. */
export function bucketPathFromUrl(url, supabaseUrl) {
  try {
    if (typeof url !== 'string' || typeof supabaseUrl !== 'string') return null;

    // Check the raw URL before URL() normalises encoded dot-segments.
    if (/(?:^|\/)(?:\.|%2e){1,2}(?=\/|[?#]|$)/i.test(url)) return null;

    const base = new URL(supabaseUrl);
    const target = new URL(url);

    if (base.protocol !== 'https:' || target.origin !== base.origin) return null;
    if (target.username || target.password) return null;

    const prefix = `/storage/v1/object/public/${IMAGE_BUCKET}/`;
    if (!target.pathname.startsWith(prefix)) return null;

    const encodedPath = target.pathname.slice(prefix.length);
    if (!encodedPath) return null;

    if (/%(?:2f|5c)/i.test(encodedPath)) return null;

    const path = decodeURIComponent(encodedPath);

    if (
      !path ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((part) => !part || part === '.' || part === '..') ||
      /[\u0000-\u001f\u007f]/.test(path)
    ) return null;

    return path;
  } catch {
    return null;
  }
}
