import { readFileSync, writeFileSync, accessSync, constants } from 'node:fs';
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('xangi-extension.json'));
if (manifest.id !== 'xangi-context' || manifest.schemaVersion !== 2 || manifest.runtime.kind !== 'managed-http') throw new Error('Invalid manifest');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
if ([pkg.version, lock.version, lock.packages[''].version].some(version => version !== manifest.version)) {
  throw new Error('Version mismatch between xangi-extension.json, package.json and package-lock.json');
}
accessSync(new URL(`../${manifest.entrypoint}`, import.meta.url), constants.X_OK);
accessSync(new URL(`../${manifest.update.prepare.command}`, import.meta.url), constants.X_OK);
read(manifest.setup.instructions);
const html = read('public/index.template.html')
  .replace('<link rel="stylesheet" href="./style.css">', () => `<style>${read('public/style.css')}</style>`)
  .replace('<script src="./app.js" defer></script>', '')
  .replace('<script src="./analysis.js" defer></script>', '')
  .replace('<script src="./macro.js" defer></script>', '')
  .replace('</body>', () => `<script>${read('public/app.js')}</script><script>${read('public/analysis.js')}</script><script>${read('public/macro.js')}</script></body>`);
writeFileSync(new URL('../public/index.html', import.meta.url), html);
console.log('Built self-contained UI for the xangi host CSP.');
