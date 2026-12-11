// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bucketPathFromUrl, extFor, sniffImageType, validateImageFile } from './image.js';
import { IMAGE_MAX_BYTES } from './constants.js';

const bytes = (...b) => new Uint8Array([...b, ...new Array(Math.max(0, 12 - b.length)).fill(0)]);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const file = (data, name, type) => new File([data], name, { type });

describe('sniffImageType (reads the real format from the bytes)', () => {
  it('recognises JPEG, PNG and WebP and nothing else', () => {
    expect(sniffImageType(JPEG)).toBe('image/jpeg'); expect(sniffImageType(PNG)).toBe('image/png'); expect(sniffImageType(WEBP)).toBe('image/webp');
    for (const bad of [new TextEncoder().encode('<svg onload=alert(1)>'), new TextEncoder().encode('GIF89a......'), new TextEncoder().encode('MZ executable'), bytes(), new Uint8Array(0)]) expect(sniffImageType(bad)).toBeNull();
  });
});

describe('validateImageFile', () => {
  it('accepts a genuine JPEG, PNG and WebP', async () => {
    expect(await validateImageFile(file(JPEG, 'a.jpg', 'image/jpeg'))).toBe('');
    expect(await validateImageFile(file(PNG, 'a.png', 'image/png'))).toBe('');
    expect(await validateImageFile(file(WEBP, 'a.webp', 'image/webp'))).toBe('');
  });
  it('rejects no file, wrong declared types (SVG, GIF, HTML), empty and oversized files', async () => {
    expect(await validateImageFile(null)).toMatch(/Choose an image/);
    for (const [name, type] of [['x.svg', 'image/svg+xml'], ['x.gif', 'image/gif'], ['x.html', 'text/html'], ['x.exe', 'application/octet-stream']]) expect(await validateImageFile(file(PNG, name, type)), type).toMatch(/JPEG, PNG or WebP/);
    expect(await validateImageFile(file(new Uint8Array(0), 'e.png', 'image/png'))).toMatch(/empty/);
    const big = file(PNG, 'big.png', 'image/png'); Object.defineProperty(big, 'size', { value: IMAGE_MAX_BYTES + 1 });
    expect(await validateImageFile(big)).toMatch(/limit is 5 MB/);
  });
  it('rejects a disguised file: right type label, wrong bytes; or bytes that contradict the label', async () => {
    expect(await validateImageFile(file(new TextEncoder().encode('<script>alert(1)</script>'), 'x.png', 'image/png'))).toMatch(/not a valid/);
    expect(await validateImageFile(file(JPEG, 'x.png', 'image/png'))).toMatch(/do not match/);
  });
});

describe('bucket helpers', () => {
  const project = 'https://abc.supabase.co';
  const publicUrl = (path) => `${project}/storage/v1/object/public/blog-images/${path}`;

  it('maps only this configured project’s public bucket URLs to storage paths', () => {
    expect(bucketPathFromUrl(publicUrl('posts/a%20b.webp'), project)).toBe('posts/a b.webp');
    expect(bucketPathFromUrl(publicUrl('posts/a.webp'), project)).toBe('posts/a.webp');
    expect(bucketPathFromUrl(`${project}/storage/v1/object/public/other-bucket/posts/a.webp`, project)).toBeNull();
  });

  it('rejects foreign projects, foreign hosts and missing configuration', () => {
    expect(bucketPathFromUrl('https://evil.example.com/storage/v1/object/public/blog-images/posts/a.webp', project)).toBeNull();
    expect(bucketPathFromUrl('https://other.supabase.co/storage/v1/object/public/blog-images/posts/a.webp', project)).toBeNull();
    expect(bucketPathFromUrl(publicUrl('posts/a.webp'), undefined)).toBeNull();
    expect(bucketPathFromUrl(null, project)).toBeNull();
  });

  it('rejects malformed or ambiguous object paths', () => {
    expect(bucketPathFromUrl(publicUrl('posts/bad%ZZ.webp'), project)).toBeNull();
    expect(bucketPathFromUrl(publicUrl('posts/%2e%2e/secret.webp'), project)).toBeNull();
    expect(bucketPathFromUrl(publicUrl('posts%2Fsecret.webp'), project)).toBeNull();
    expect(bucketPathFromUrl(publicUrl('posts%5Csecret.webp'), project)).toBeNull();
    expect(bucketPathFromUrl(publicUrl(''), project)).toBeNull();
  });

  it('keeps the expected image extensions', () => {
    expect(extFor('image/webp')).toBe('webp');
    expect(extFor('image/png')).toBe('png');
    expect(extFor('image/jpeg')).toBe('jpg');
  });
});
