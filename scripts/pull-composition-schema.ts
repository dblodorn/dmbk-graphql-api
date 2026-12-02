/*
 * Copies the album-artwork editor's published composition JSON Schemas into
 * `src/lib/album-artwork/schemas/`, one file per version, unchanged. Finalize
 * validates scenes against these copies (`lib/album-artwork/schemas.ts`); a
 * version without a copy is refused. Run it when the editor publishes a new
 * version, then deploy before the editor does.
 *
 *   npm run album-artwork:schema-pull                      # from ../create-album-artwork/public/schemas/composition/
 *   npm run album-artwork:schema-pull -- --from <dir|url>  # another checkout, or the deployed site's base URL
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TARGET = path.resolve(here, '../src/lib/album-artwork/schemas');
const flag = process.argv.indexOf('--from');
const FROM = flag > 0 ? process.argv[flag + 1] : path.resolve(here, '../../create-album-artwork/public/schemas/composition');
const FILE = /^v\d+\.json$/;

async function sources(): Promise<[string, string][]> {
  if (/^https:\/\//.test(FROM)) {
    // A URL can't be listed: fetch v1, v2, … until one is missing.
    const out: [string, string][] = [];
    for (let v = 1; ; v++) {
      const res = await fetch(`${FROM.replace(/\/+$/, '')}/v${v}.json`, { redirect: 'error' });
      if (res.status === 404) break;
      if (!res.ok) throw new Error(`v${v}.json: HTTP ${res.status}`);
      out.push([`v${v}.json`, await res.text()]);
    }
    return out;
  }
  const names = (await readdir(FROM)).filter((n) => FILE.test(n));
  return Promise.all(names.map(async (n): Promise<[string, string]> => [n, await readFile(path.join(FROM, n), 'utf8')]));
}

async function main(): Promise<void> {
  const files = await sources();
  if (!files.length) throw new Error(`No composition schemas found at ${FROM}`);
  await mkdir(TARGET, { recursive: true });
  for (const [name, text] of files) {
    const schema = JSON.parse(text) as { $id?: string };
    if (!schema.$id?.endsWith(`/schemas/composition/${name}`)) throw new Error(`${name}: unexpected $id ${schema.$id}`);
    await writeFile(path.join(TARGET, name), text);
    console.log(`${name}: copied (${text.length} bytes)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
