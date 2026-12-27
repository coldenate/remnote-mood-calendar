import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const files = {};
for (const name of ['manifest.json', 'index.html', 'App.css', 'logo.svg', 'logo.png', 'screenshot.png']) {
  files[name] = readFileSync(`public/${name}`);
}
// The install ZIP flattens public/ into its root.
files['LICENSE.txt'] = readFileSync('LICENSE.txt');
files['README.md'] = Buffer.from(readFileSync('README.md', 'utf8').replaceAll('](public/', ']('));
files['THIRD_PARTY_NOTICES.txt'] = readFileSync('THIRD_PARTY_NOTICES.txt');

for (const name of ['index', 'daily', 'calendar']) {
  const result = await build({
    entryPoints: [`src/widgets/${name}.tsx`],
    bundle: true, write: false, minify: true, target: 'es2020',
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'none'
  });
  const js = result.outputFiles[0];
  files[`${name}-sandbox.js`] = js.contents;
  files[`${name}.js`] = Buffer.from(`const IMPORT_META=import.meta;\n${js.text}`);
}
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
for (const [name, contents] of Object.entries(files)) writeFileSync(`dist/${name}`, contents);
writeFileSync('PluginZip.zip', zipSync(files));
console.log('Built PluginZip.zip');
