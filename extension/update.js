// R-EXT-02: the extension brings itself up to date from Itadaki, which holds it (R-EXT-01). Chrome only updates by
// itself what comes from its own store. The user shows the folder of the extension once; its files are replaced there.

const numbers = (version) => String(version).split('.').map(Number);
const isAfter = (a, b) => {
  const [x, y] = [numbers(a), numbers(b)];
  const at = [0, 1, 2, 3].find((i) => (x[i] ?? 0) !== (y[i] ?? 0));
  return at !== undefined && (x[at] ?? 0) > (y[at] ?? 0);
};

const get = async (server, path) => {
  const r = await fetch(`${server}/extension/${path}`, { credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r;
};

/** The version held by Itadaki when it is after ours, else ''. An older Itadaki holds none. */
export async function newVersion(server) {
  try {
    const { version } = await (await get(server, 'manifest.json')).json();
    return isAfter(version, chrome.runtime.getManifest().version) ? version : '';
  } catch (e) {
    console.info('no extension in this Itadaki', e);
    return '';
  }
}

// ---------------------------------------------------------------- the folder, remembered by the browser

const base = () =>
  new Promise((done, fail) => {
    const r = indexedDB.open('itadaki', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kept');
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
const kept = async (mode, act) => {
  const store = (await base()).transaction('kept', mode).objectStore('kept');
  return new Promise((done, fail) => {
    const r = act(store);
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
};

/** R-EXT-04: the file goes with the downloads of the user, as from any page. */
export function save(blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'itadaki-extension.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Can this browser show a folder to write in? Brave has turned that off. */
export const canUpdate = () => typeof window.showDirectoryPicker === 'function';

export class WrongFolder extends Error {}

/** Is it really the folder this extension runs from? Nothing is ever written anywhere else. */
async function isOurs(folder) {
  try {
    const file = await (await folder.getFileHandle('manifest.json')).getFile();
    const [there, here] = [JSON.parse(await file.text()), chrome.runtime.getManifest()];
    return there.version === here.version && there.side_panel?.default_path === here.side_panel.default_path;
  } catch (e) {
    console.info('not the extension', e);
    return false;
  }
}

async function ourFolder() {
  const known = await kept('readonly', (s) => s.get('folder')).catch(() => null);
  if (known && (await known.requestPermission({ mode: 'readwrite' })) === 'granted' && (await isOurs(known)))
    return known;
  const folder = await window.showDirectoryPicker({ id: 'itadaki', mode: 'readwrite' });
  if (!(await isOurs(folder))) throw new WrongFolder();
  await kept('readwrite', (s) => s.put(folder, 'folder')).catch((e) => console.info('folder asked again', e));
  return folder;
}

/** To be called from a click. All the files are read before the first one is written, the manifest comes last. */
export async function update(server) {
  const folder = await ourFolder();
  const paths = await (await get(server, 'files.json')).json();
  if (!paths.includes('manifest.json') || !paths.every((p) => /^\w[\w.-]*(\/\w[\w.-]*)*$/.test(p)))
    throw new Error('unexpected files');
  paths.sort((a, b) => (a === 'manifest.json') - (b === 'manifest.json'));
  const files = await Promise.all(paths.map(async (p) => [p, await (await get(server, p)).blob()]));
  for (const [path, content] of files) {
    const parts = path.split('/');
    let into = folder;
    for (const name of parts.slice(0, -1)) into = await into.getDirectoryHandle(name, { create: true });
    const out = await (await into.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await out.write(content);
    await out.close();
  }
}
