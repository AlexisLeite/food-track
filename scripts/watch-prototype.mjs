import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, rename, stat, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const source = fileURLToPath(new URL('../public/prototipo/', import.meta.url));
const destination = process.argv[2];
if (!destination) throw new Error('Indicá la carpeta de destino del prototipo');
const digest = (...parts) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex').slice(0, 16);
};
let dependencies = [], previous;
async function publish() {
  const target = await realpath(destination);
  if (target === await realpath(source)) throw new Error('El destino debe ser otra carpeta');
  const names = (await readdir(source, { withFileTypes: true }))
    .filter(file => file.isFile() && !file.name.startsWith('.') && /\.(js|css|html|svg|woff2)$/.test(file.name))
    .map(file => file.name).sort();
  const inputs = new Set([...names.map(name => join(source, name)), ...dependencies]);
  const stamp = JSON.stringify([target, await Promise.all([...inputs].map(async path =>
    [path, (await stat(path).catch(() => null))?.mtimeMs]))]);
  if (stamp === previous && await access(join(target, 'watch.json')).then(() => true, () => false)) return;

  const files = new Map(await Promise.all(names.map(async name => [name, await readFile(join(source, name))])));
  const bundle = await build({
    absWorkingDir: source, entryPoints: ['app.js'], bundle: true, format: 'esm',
    platform: 'browser', write: false, metafile: true, target: 'es2020'
  });
  await build({ absWorkingDir: source, entryPoints: ['watch.js'], write: false, format: 'esm' });
  dependencies = Object.keys(bundle.metafile.inputs).map(name => join(source, name)).sort();
  const js = digest(bundle.outputFiles[0].contents);
  const css = digest(...names.filter(name => name.endsWith('.css')).map(name => files.get(name)));
  const shell = digest(files.get('index.html'), files.get('watch.js'),
    ...names.filter(name => /\.(svg|woff2)$/.test(name)).map(name => files.get(name)));
  const version = { js, css, shell };
  files.set('hot.js', bundle.outputFiles[0].contents);
  files.set('index.html', Buffer.from(files.get('index.html').toString()
    .replace('./watch.js', './watch.js?' + new URLSearchParams(version).toString().replaceAll('&', '&amp;'))
    .replaceAll('.css"', '.css?v=' + css + '"')));
  // Commit the manifest last so a failed build keeps the previous version live.
  files.set('watch.json', Buffer.from(JSON.stringify(version)));
  for (const [name, data] of files) {
    const path = join(target, name);
    if ((await readFile(path).catch(() => null))?.equals(data)) continue;
    const temp = join(target, '.watch-' + name);
    await writeFile(temp, data);
    await rename(temp, path);
    console.log('Published', name);
  }
  previous = stamp;
}
while (true) {
  try { await publish(); }
  catch (error) { console.error(error.message); await delay(1500); }
  await delay(400);
}
