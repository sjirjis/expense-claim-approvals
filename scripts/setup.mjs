// Copies the fonts into public/vendor, then creates the local database tables.
import { copyFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vendor');
mkdirSync(out, { recursive: true });
const copy = (from, to) => copyFileSync(join(root, 'node_modules', from), join(out, to));
for (const w of [400, 500, 600, 700]) copy(`@fontsource/figtree/files/figtree-latin-${w}-normal.woff2`, `figtree-${w}.woff2`);
for (const w of [600, 700]) copy(`@fontsource/fraunces/files/fraunces-latin-${w}-normal.woff2`, `fraunces-${w}.woff2`);

const persist = process.env.PERSIST_TO ? ` --persist-to "${process.env.PERSIST_TO}"` : '';
execSync(`npx wrangler d1 execute claims-demo --local --file schema.sql${persist}`, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
console.log('Setup done: fonts copied, local database ready.');
