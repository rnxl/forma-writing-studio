import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

// Build first, then pass only the folder intended for static upload:
// node scripts/test-static.mjs static-dist
// This deliberately uses an ordinary file server, never Vite transformations or
// an SPA fallback that could disguise a missing module as a successful response.
const root = path.resolve(process.argv[2] ?? 'static-dist');
const project = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(project, 'package.json'));
const ts = require('typescript');
const mounts = ['/', '/nested/forma/'];
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png',
};
assert.ok((await stat(root)).isDirectory(), 'The upload directory must exist.');

function fileFor(pathname) {
  const mount = pathname.startsWith(mounts[1]) ? mounts[1] : mounts[0];
  const relative = decodeURIComponent(pathname.slice(mount.length));
  const file = path.resolve(root, relative || 'index.html');
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return file;
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const file = fileFor(url.pathname);
    if (!file) { response.writeHead(403).end(); return; }
    const content = await readFile(file);
    response.writeHead(200, {
      'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    }).end(content);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const origin = `http://127.0.0.1:${server.address().port}`;
const parseCache = new Map();

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(([, key, , value]) => [key.toLowerCase(), value]));
}

function moduleReferences(text, key) {
  if (parseCache.has(key)) return parseCache.get(key);
  const source = ts.createSourceFile(key, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const refs = [];
  const string = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const value = string(node.moduleSpecifier);
      if (value !== null) refs.push({ value, kind: 'static' });
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const value = string(node.arguments[0]);
      if (value !== null) refs.push({ value, kind: 'dynamic' });
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
      const value = string(node.arguments?.[0]);
      if (value !== null && node.arguments?.[1]?.getText(source) === 'import.meta.url') refs.push({ value, kind: 'asset' });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  parseCache.set(key, refs);
  return refs;
}

async function inspectMount(mount) {
  const page = origin + mount;
  const response = await fetch(page);
  assert.equal(response.status, 200, `${mount}: index must be served`);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  const html = await response.text();
  const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map(([tag]) => attributes(tag));
  const entries = scripts.filter(tag => tag.type === 'module' && tag.src).map(tag => tag.src);
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => attributes(tag));
  const styles = links.filter(tag => tag.rel === 'stylesheet').map(tag => tag.href);
  assert.ok(entries.length, `${mount}: index must load a compiled module entry`);
  assert.ok(styles.length, `${mount}: index must load compiled CSS`);
  assert.ok(!scripts.some(tag => /\.(?:tsx?|jsx)(?:[?#]|$)/i.test(tag.src ?? '')), `${mount}: browsers cannot execute raw TS/TSX/JSX`);
  assert.doesNotMatch(html, /\/@vite\/client|react-refresh/, `${mount}: upload must not contain Vite development entrypoints`);

  const visited = new Map();
  const graph = new Map();
  const resolveLocal = (value, base, kind) => {
    if (/^(?:https?:|data:|blob:)/.test(value)) return null;
    assert.ok(kind === 'asset' || value.startsWith('.') || value.startsWith('/'), `Unbundled bare module specifier: ${value}`);
    const url = new URL(value, base);
    assert.equal(url.origin, origin);
    assert.ok(url.pathname.startsWith(mount), `${mount}: asset escapes the subdirectory: ${value}`);
    assert.ok(!/\.(?:tsx?|jsx)(?:$|[?#])/i.test(url.pathname), `${mount}: uncompiled source referenced: ${value}`);
    assert.ok(!url.pathname.includes('/@fs/'), `${mount}: local development file URL leaked`);
    return url;
  };
  const fetchAsset = async (value, base, forceMime, kind = 'asset') => {
    const url = resolveLocal(value, base, kind);
    if (!url) return null;
    if (visited.has(url.href)) return url.href;
    const result = await fetch(url);
    assert.equal(result.status, 200, `Missing static asset: ${url.pathname}`);
    const type = result.headers.get('content-type');
    const extension = path.posix.extname(url.pathname);
    const expected = forceMime ?? mime[extension];
    if (expected) assert.equal(type?.split(';')[0], expected, `Wrong MIME type: ${url.pathname}`);
    const text = await result.text();
    assert.ok(!/^\s*<!doctype html/i.test(text), `HTML fallback was served as an asset: ${url.pathname}`);
    visited.set(url.href, extension);
    if (extension === '.js' || extension === '.mjs') {
      graph.set(url.href, []);
      const refs = moduleReferences(text, url.pathname.slice(mount.length));
      for (const ref of refs) {
        const child = await fetchAsset(ref.value, url.href, undefined, ref.kind);
        if (child) graph.get(url.href).push({ child, kind: ref.kind });
      }
    }
    return url.href;
  };
  const entryUrls = [];
  for (const entry of entries) {
    assert.match(entry, /\.m?js(?:[?#]|$)/, `${mount}: script entry must be compiled JavaScript`);
    entryUrls.push(await fetchAsset(entry, page, 'text/javascript'));
  }
  for (const style of styles) {
    assert.match(style, /\.css(?:[?#]|$)/);
    await fetchAsset(style, page, 'text/css');
  }
  for (const icon of links.filter(tag => tag.rel === 'icon' && tag.href)) await fetchAsset(icon.href, page);

  const workerAssets = [...visited.keys()].filter(url => /\/model\.worker-[^/]+\.js$/.test(new URL(url).pathname));
  assert.ok(workerAssets.length, `${mount}: lazy model worker must be included in the upload`);
  const eager = new Set(entryUrls);
  const queue = [...entryUrls];
  for (const current of queue) {
    for (const edge of graph.get(current) ?? []) {
      if (edge.kind === 'static' && !eager.has(edge.child)) { eager.add(edge.child); queue.push(edge.child); }
    }
  }
  assert.ok(workerAssets.every(url => !eager.has(url)), `${mount}: worker must remain outside the eager page module graph`);
  assert.ok([...graph.values()].flat().some(edge => edge.kind === 'dynamic'), `${mount}: model runtime should remain lazy`);
  console.log(`${mount}: ${visited.size} compiled assets resolved with static MIME types; ${workerAssets.length} lazy worker assets found.`);
}

try {
  for (const mount of mounts) await inspectMount(mount);
  const missing = await fetch(origin + '/nested/forma/missing-module.js');
  assert.equal(missing.status, 404, 'The verification server must not hide missing modules behind index.html.');
  console.log('Static upload checks passed at both root and nested paths.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
