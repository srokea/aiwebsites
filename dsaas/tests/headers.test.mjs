// Pilnuje _headers strony Perfect Smile: każda strona HTML ma dokładnie jedną regułę z Content-Security-Policy
// (Cloudflare Pages SUMUJE nagłówki z kilku pasujących reguł, więc dwa CSP byłyby egzekwowane naraz).
// Uruchom: node --test dsaas/tests/headers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const SITE = new URL('../../clients/stomatolodzy/active/perfect-smile/', import.meta.url);

function parseHeaders(text) {
  const rules = [];
  let cur = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\S/.test(line)) { cur = { pattern: line.trim(), headers: {} }; rules.push(cur); continue; }
    const m = line.trim().match(/^(!?)\s*([A-Za-z-]+)(?::\s*(.*))?$/);
    if (m && cur) cur.headers[m[2].toLowerCase()] = m[1] ? null : m[3];
  }
  return rules;
}
const matches = (pattern, path) => new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(path);
const cspRulesFor = (rules, path) => rules.filter((r) => matches(r.pattern, path) && r.headers['content-security-policy']);

async function htmlPaths(dir = '', out = []) {
  for (const e of await readdir(new URL(dir, SITE), { withFileTypes: true })) {
    if (['dist', 'node_modules', '.dsaas', 'inspo', 'anty-inspo', 'photos', 'functions', 'supabase', 'tests'].includes(e.name)) continue;
    if (e.isDirectory()) await htmlPaths(`${dir}${e.name}/`, out);
    else if (e.name.endsWith('.html')) out.push(dir === '' && e.name === 'index.html' ? ['/', '/index.html'] : [`/${dir}${e.name}`, `/${dir}${e.name.replace(/\.html$/, '')}`.replace(/\/index$/, '/')]);
  }
  return out;
}

test('_headers: każda strona HTML ma dokładnie jedną regułę z CSP', async () => {
  const rules = parseHeaders(await readFile(new URL('_headers', SITE), 'utf8'));
  const pages = (await htmlPaths()).flat();
  assert.ok(pages.includes('/') && pages.includes('/privacy.html') && pages.includes('/panel/index.html') && pages.includes('/wypis/index.html'), pages.join(' '));
  for (const extra of ['/panel', '/panel/', '/wypis', '/wypis/', '/privacy']) pages.push(extra);
  for (const path of pages) assert.equal(cspRulesFor(rules, path).length, 1, `CSP dla ${path}: ${cspRulesFor(rules, path).map((r) => r.pattern)}`);
});

test('_headers: CSP strony głównej — Turnstile, mapy, bez unsafe-inline; reguła /* bez CSP', async () => {
  const rules = parseHeaders(await readFile(new URL('_headers', SITE), 'utf8'));
  const csp = cspRulesFor(rules, '/')[0].headers['content-security-policy'];
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /connect-src 'self'(;|$)/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  assert.ok(!rules.find((r) => r.pattern === '/*').headers['content-security-policy'], 'CSP nie idzie przez /*');
});

test('strona główna i polityka: bez skryptów i stylów inline ani atrybutów style/on*', async () => {
  for (const f of ['index.html', 'privacy.html']) {
    const html = await readFile(new URL(f, SITE), 'utf8');
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].filter((m) => !/\bsrc=|type="application\/ld\+json"/.test(m[1]));
    assert.equal(scripts.length, 0, `${f}: skrypt inline`);
    assert.ok(!/<style\b/i.test(html), `${f}: <style>`);
    assert.ok(!/\sstyle\s*=/i.test(html), `${f}: atrybut style`);
    assert.ok(!/\son[a-z]+\s*=/i.test(html), `${f}: atrybut on*`);
  }
});
