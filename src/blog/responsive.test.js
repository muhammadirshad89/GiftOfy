// @vitest-environment node
// STATIC checks that the responsive rules exist. They do NOT replace opening the blog on real phones and tablets
// (which cannot be done in an automated unit test); see the manual checklist in docs/BLOG.md.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const pub = fs.readFileSync('src/styles/global.css', 'utf8');
const adm = fs.readFileSync('src/styles/blog-admin.css', 'utf8');
const rule = (css, sel) => (css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{[^}]*\\}`, 'g')) || []).join('');

describe('public blog CSS is responsive', () => {
  it('the card grid is 1 column on phones, 2 from 640px and 3 from 980px', () => {
    expect(rule(pub, '.bp-grid')).toMatch(/grid-template-columns:1fr/);
    expect(pub).toMatch(/@media\(min-width:640px\)\{\.bp-grid\{grid-template-columns:repeat\(2,1fr\)\}\}/);
    expect(pub).toMatch(/@media\(min-width:980px\)\{\.bp-grid\{grid-template-columns:repeat\(3,1fr\)\}\}/);
  });
  it('the featured card stacks on mobile and goes side by side on wide screens', () => {
    expect(rule(pub, '.bp-featured')).toMatch(/flex-direction:column/);
    expect(pub).toMatch(/@media\(min-width:800px\)\{\.bp-featured\{flex-direction:row\}/);
  });
  it('images and tables can never overflow the page', () => {
    for (const sel of ['.bp-hero img', '.bp-fig img']) expect(rule(pub, sel)).toMatch(/max-width:100%|width:100%/);
    expect(rule(pub, '.bp-fig img')).toMatch(/height:auto/);
    expect(rule(pub, '.bp-table')).toMatch(/overflow-x:auto/);
    expect(rule(pub, '.bp-body pre')).toMatch(/overflow-x:auto/);
  });
  it('the headline scales fluidly, the reading column is capped, and share/search controls are comfortable tap targets', () => {
    expect(rule(pub, '.bp h1')).toMatch(/clamp\(/);
    expect(pub).toMatch(/\.bp-head,\.bp-body[^{]*\{max-width:720px/);
    expect(pub.match(/\.bp-share a,\.bp-copy\{[^}]*\}/)?.[0]).toMatch(/min-height:40px/);
    expect(rule(pub, '.bp-search input[type=search]')).toMatch(/min-height:48px/);
  });
});

describe('admin editor CSS is usable on a phone', () => {
  it('the toolbar scrolls sideways instead of wrapping off-screen, with 40px+ buttons', () => {
    expect(rule(adm, '.be-bar')).toMatch(/overflow-x:auto/);
    expect(rule(adm, '.be-btn')).toMatch(/min-height:40px/);
    expect(rule(adm, '.be-btn')).toMatch(/min-width:40px/);
  });
  it('form rows collapse to one column below 760px and the action bar stays reachable', () => {
    expect(rule(adm, '.bf .row2')).toMatch(/grid-template-columns:1fr(?!\s*1fr)/);
    expect(adm).toMatch(/@media\(min-width:760px\)\{\.bf \.row2\{grid-template-columns:1fr 1fr\}\}/);
    expect(rule(adm, '.bf-actions')).toMatch(/position:sticky/);
  });
});
