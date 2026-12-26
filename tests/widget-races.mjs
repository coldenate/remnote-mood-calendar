// Emit a standalone HTML regression page without a test framework or network connection.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['tests/widget-races.js'], bundle: true, write: false, target: 'es2020',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: { '@remnote/plugin-sdk': './tests/widget-sdk.js' },
});
const logo = 'data:image/svg+xml;base64,' + readFileSync('public/logo.svg').toString('base64');
const code = result.outputFiles[0].text.replaceAll('./logo.svg', logo);
console.log(`<!doctype html><meta charset="utf-8"><title>Mood Calendar widget tests</title>
<pre id="result">Running…</pre><div id="fixture"></div><script>${code}</script>`);
