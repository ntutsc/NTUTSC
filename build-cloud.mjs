import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
function publicFiles(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(item => {
    if (item.isSymbolicLink()) throw new Error('Public assets must not be links.');
    const relative = prefix + item.name;
    return item.isDirectory() ? publicFiles(path.join(directory, item.name), relative + '/') : [relative];
  });
}
for (const args of [['build-online.mjs', '--public'], ['scripts/run-framework.mjs', 'build']]) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'dist/.openai/hosting.json'), 'utf8'));
if (manifest.static || manifest.d1 !== 'DB') throw new Error('Cloud build must preserve the DB binding and Worker deployment.');
// The portable CommonJS project retains its original browser UMD files. Vite
// emits .mjs entries, while the Worker and Vinext SSR loader expect .js paths.
const entry = path.join(root, 'dist/server/index.js');
const moduleEntry = path.join(root, 'dist/server/index.mjs');
if (fs.existsSync(moduleEntry)) {
  fs.copyFileSync(moduleEntry, entry);
  const configPath = path.join(root, 'dist/server/wrangler.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.main = 'index.js';
  config.assets = { ...config.assets, binding: 'ASSETS', run_worker_first: true };
  for (const database of config.d1_databases || []) database.migrations_dir = '../../drizzle';
  fs.writeFileSync(configPath, JSON.stringify(config));
}
if (!fs.existsSync(path.join(root, 'dist/server/index.js'))) throw new Error('Missing server entrypoint.');
const ssrModuleEntry = path.join(root, 'dist/server/ssr/index.mjs');
const ssrEntry = path.join(root, 'dist/server/ssr/index.js');
// Client SSR chunks import index.mjs. Forward the loader's index.js to that
// same module so React's dispatcher and hooks do not get separate instances.
if (fs.existsSync(ssrModuleEntry)) fs.writeFileSync(ssrEntry, "export * from './index.mjs';\nexport { default } from './index.mjs';\n");
if (!fs.existsSync(ssrEntry)) throw new Error('Missing SSR entrypoint required by the Vinext loader.');
const meetingAssets=(await import('./build/generated-private-assets.mjs')).default;
const privateNames=Object.entries(meetingAssets).filter(([,value])=>!value.publicURL).map(([name])=>name);
// Private bytes live only in the Worker. Do not rely on CDN/hosting routing to
// run application authorization in front of a file in the public directory.
for(const base of ['dist/client','dist'])for(const relative of privateNames){
  const target=path.resolve(root,base,relative),boundary=path.resolve(root,base)+path.sep;
  if(!target.startsWith(boundary))throw new Error('Invalid generated asset path.');
  if(fs.lstatSync(target,{throwIfNoEntry:false})?.isFile())fs.unlinkSync(target);
}
// Remove only allowlisted files left by the previous static build. Runtime
// assets now live under dist/client; never remove directories or user data.
const outputRoot = path.resolve(root, 'dist');
for (const relative of ['index.html', ...publicFiles(path.join(root, 'public'))]) {
  const oldAsset = path.resolve(outputRoot, relative);
  if (!oldAsset.startsWith(outputRoot + path.sep)) throw new Error('Invalid output path.');
  if (fs.lstatSync(oldAsset, { throwIfNoEntry: false })?.isFile()) fs.unlinkSync(oldAsset);
}
console.log('Cloud archive and mail server built; Google credentials are supplied only by the hosting secret store.');
