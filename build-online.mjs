import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { privateArea } from './server/workspace-access.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const serverAssets = process.argv.includes('--public');
const output = path.join(root, serverAssets ? 'public' : 'dist');
const assets = [...(serverAssets ? [] : ['index.html']), 'styles.css', 'app.js', 'document-paragraphs.js', 'core.js', 'documents.js', 'speech.js', 'speech-worker.js', 'stamps.js', 'template-rules.js', 'template-reference.js', 'native-docx.js', 'materials.js', 'materials.css', 'delivery.js', 'cloud-delivery.js', 'personnel-data.js', 'personnel.js', 'personnel-import.js', 'cloud-sources.js', 'form-choices.js', 'regulations-data.js', 'ai-polish.js', 'ai-polish-worker.js', 'assets/council-logo.jpg', 'reference-theme.css', 'vendor/jszip.min.js', 'vendor/JSZIP-LICENSE.txt'];
const kinds = ['notice', 'signin', 'establishment', 'proposal', 'resolutions', 'minutes'];
assets.push('meeting-form.js','council-bridge.js','council-meeting-bridge.js','workspace-integration.css','workspace-tools.js','ai-services.js','pdf-fonts.js','scheduled-delivery.js','vendor/pdf-lib.min.js','vendor/PDF-LIB-LICENSE.md','vendor/fontkit.umd.min.js','vendor/FONTKIT-README.md');
assets.push('vendor/pdf.min.mjs','vendor/pdf.worker.min.mjs','vendor/PDFJS-LICENSE.txt');
assets.push('templates/council-report-base.docx');
const brandFiles = ['ntut-student-union-banner.png','ntut-student-union-logo.png'];
for (const name of brandFiles) { const target=path.join(output,'brand',name); fs.mkdirSync(path.dirname(target),{recursive:true}); fs.copyFileSync(path.join(root,'report-assets','brand',name),target); assets.push('brand/'+name); }
const metadata = JSON.parse(fs.readFileSync(path.join(root, 'templates/metadata.json'), 'utf8'));
for (const kind of kinds) {
  const name = 'templates/' + kind + '.docx';
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex');
  if (hash !== metadata.templates[kind].sha256) throw new Error('Original template changed: ' + kind);
  assets.push(name);
}
fs.mkdirSync(output, { recursive: true });
const manifest = {};
const visibleAssets = assets.filter(name => !serverAssets || privateArea('/' + name) !== 'meeting');
for (const name of assets) {
  const target = path.join(output, name);
  if (serverAssets && !visibleAssets.includes(name)) {
    const bytes = fs.readFileSync(path.join(root, name));
    const binary = name.endsWith('.docx');
    manifest[name] = { content: bytes.toString(binary ? 'base64' : 'utf8'), encoding: binary ? 'base64' : 'utf8', mime: binary ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/javascript; charset=utf-8' };
    // Delete only this known generated file, never source or user data.
    if (fs.lstatSync(target, {throwIfNoEntry:false})?.isFile()) fs.unlinkSync(target);
    continue;
  }
  manifest[name] = { publicURL: '/' + name };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!name.startsWith('brand/')) fs.copyFileSync(path.join(root, name), target);
}
if (serverAssets) fs.writeFileSync(path.join(root, 'build/generated-private-assets.mjs'), 'export default ' + JSON.stringify(manifest) + ';\n');
function walk(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const name = prefix + entry.name;
    if (entry.isSymbolicLink()) throw new Error('Unexpected link in public assets: ' + name);
    return entry.isDirectory() ? walk(path.join(directory, entry.name), name + '/') : [name];
  });
}
const published = walk(output);
if (published.length !== visibleAssets.length || published.some(name => !visibleAssets.includes(name))) throw new Error('Unexpected public asset; inspect dist before publishing.');
const bytes = visibleAssets.reduce((sum, name) => sum + fs.statSync(path.join(output, name)).size, 0);
console.log('Built online meeting tool: ' + visibleAssets.length + ' public assets, ' + (assets.length-visibleAssets.length) + ' server-only assets, ' + bytes + ' public bytes; original template hashes verified.');
