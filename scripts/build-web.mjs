import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const outdir = path.join(root, 'dist/web');
await mkdir(outdir, { recursive: true });
const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['public/app.js', 'public/base.css', 'public/comida.css', 'public/diario.css'],
  outdir, entryNames: '[name]-[hash]', chunkNames: 'chunk-[hash]',
  bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2020',
  define: { 'process.env.NODE_ENV': '"production"' },
  external: ['*.woff2'], metafile: true
});
let html = await readFile(path.join(root, 'public/index.html'), 'utf8');
for (const [file, { entryPoint }] of Object.entries(metafile.outputs)) {
  if (entryPoint) html = html.replace('"/' + path.basename(entryPoint) + '"', '"/' + path.basename(file) + '"');
}
for (const asset of ['icons', 'icons.svg', 'comida.webmanifest', 'push-worker.js', 'dm-sans.woff2',
  'geist.woff2', 'geist-license.txt', 'lucide-license.txt', 'OFL.txt']) {
  await cp(path.join(root, 'public', asset), path.join(outdir, asset), { recursive: true });
}
await writeFile(path.join(outdir, 'index.html'), html);
