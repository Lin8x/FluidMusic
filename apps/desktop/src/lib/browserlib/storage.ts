// Where the browser library keeps things: IndexedDB database "fm-browserlib",
// object store "kv". The service worker (public/sw.js) reads the same keys to
// play songs and show covers:
//   sources       [{id, kind: 'folder' | 'imported', name, handle?}]
//   index         the Index from model.ts
//   cover:<album> a Blob (an embedded picture) for that album
//   id            this library's random id
// Imported files live in the origin's private file system (OPFS), "imported/".
import { answer, buildIndex, type FileRef, type Index, type Scanned } from './model';
import { AUDIO_EXT, HEAD_BYTES, readTags, TAIL_BYTES } from './tags';

export interface Source {
  id: string;
  kind: 'folder' | 'imported';
  name: string;
  handle?: FileSystemDirectoryHandle;
}

const DB = 'fm-browserlib';

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const d = await db();
  return new Promise((ok, no) => {
    const r = d.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => ok(r.result as T | undefined);
    r.onerror = () => no(r.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('kv', 'readwrite');
    if (value === undefined) tx.objectStore('kv').delete(key);
    else tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => no(tx.error);
  });
}

export const canPickFolders = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export const canImport = typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;

export async function libraryId(): Promise<string> {
  let id = await kvGet<string>('id');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    await kvSet('id', id);
  }
  return id;
}

export const sources = async () => (await kvGet<Source[]>('sources')) ?? [];

/** Asks for a music folder (Chrome, Edge) and remembers it. */
export async function addFolder(): Promise<Source | null> {
  const pick = (window as unknown as { showDirectoryPicker: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await pick({ id: 'fluidmusic-music', mode: 'read' });
  } catch {
    return null; // cancelled
  }
  const list = await sources();
  const src: Source = { id: crypto.randomUUID(), kind: 'folder', name: handle.name, handle };
  await kvSet('sources', [...list, src]);
  return src;
}

async function importedDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('imported', { create: true });
}

/** Copies files into this browser's own storage (every browser). */
export async function importFiles(files: File[], onProgress?: (done: number, total: number) => void): Promise<number> {
  const dir = await importedDir();
  let n = 0;
  for (const f of files) {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    if (!AUDIO_EXT.includes(ext) && !/\.(jpe?g|png)$/i.test(f.name)) continue;
    const h = await dir.getFileHandle(f.name, { create: true });
    const w = await h.createWritable();
    await w.write(f);
    await w.close();
    n++;
    onProgress?.(n, files.length);
  }
  const list = await sources();
  if (!list.some((s) => s.kind === 'imported')) await kvSet('sources', [...list, { id: 'imported', kind: 'imported', name: 'Added to this browser' }]);
  try {
    await navigator.storage.persist?.();
  } catch {
    /* best effort: asks the browser not to clear it */
  }
  return n;
}

export async function removeSource(id: string): Promise<void> {
  const list = await sources();
  if (id === 'imported') {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('imported', { recursive: true }).catch(() => undefined);
  }
  await kvSet('sources', list.filter((s) => s.id !== id));
}

async function rootOf(s: Source): Promise<FileSystemDirectoryHandle> {
  return s.kind === 'imported' ? importedDir() : s.handle!;
}

/** Whether a picked folder may be read now; with `ask`, asks (needs a click). */
export async function allowed(s: Source, ask = false): Promise<boolean> {
  if (s.kind === 'imported' || !s.handle) return true;
  const h = s.handle as FileSystemDirectoryHandle & {
    queryPermission(o: object): Promise<PermissionState>;
    requestPermission(o: object): Promise<PermissionState>;
  };
  if ((await h.queryPermission({ mode: 'read' })) === 'granted') return true;
  return ask && (await h.requestPermission({ mode: 'read' })) === 'granted';
}

export async function fileOf(ref: FileRef): Promise<File> {
  const s = (await sources()).find((x) => x.id === ref.source);
  if (!s) throw new Error('That music is no longer in this browser');
  let dir = await rootOf(s);
  for (const part of ref.path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(ref.path[ref.path.length - 1])).getFile();
}

const COVER_NAMES = ['cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.png', 'front.jpg'];

/** Reads every source again and saves a fresh index. */
export async function scan(onProgress?: (done: number, total: number) => void): Promise<Index> {
  const found: { ref: FileRef; handle: FileSystemFileHandle; cover?: FileRef }[] = [];
  for (const s of await sources()) {
    if (!(await allowed(s))) continue;
    const walk = async (dir: FileSystemDirectoryHandle, path: string[]) => {
      const here: { ref: FileRef; handle: FileSystemFileHandle }[] = [];
      let cover: FileRef | undefined;
      for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (name.startsWith('.')) continue;
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, [...path, name]);
        else if (COVER_NAMES.includes(name.toLowerCase())) cover = { source: s.id, path: [...path, name] };
        else if (AUDIO_EXT.includes(name.split('.').pop()?.toLowerCase() ?? '')) here.push({ ref: { source: s.id, path: [...path, name] }, handle: h as FileSystemFileHandle });
      }
      for (const f of here) found.push({ ...f, cover });
    };
    await walk(await rootOf(s), []);
  }
  const items: Scanned[] = [];
  const pictures: { path: string; pic: Blob }[] = [];
  let done = 0;
  for (const f of found) {
    try {
      const file = await f.handle.getFile();
      const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
      const tail = new Uint8Array(await file.slice(Math.max(0, file.size - TAIL_BYTES)).arrayBuffer());
      const tags = readTags(file.name, head, tail, file.size);
      if (tags.picture) pictures.push({ path: f.ref.source + '/' + f.ref.path.join('/'), pic: new Blob([tags.picture.data as Uint8Array<ArrayBuffer>], { type: tags.picture.mime }) });
      tags.picture = tags.picture ? { mime: tags.picture.mime, data: new Uint8Array(0) } : null;
      items.push({ file: f.ref, tags, folderCover: f.cover });
    } catch {
      /* unreadable file: skipped */
    }
    onProgress?.(++done, found.length);
  }
  const ix = buildIndex(items, await libraryId());
  // One embedded picture per album.
  for (const al of ix.albums) {
    const c = ix.covers[al.id];
    if (c?.track) {
      const ref = ix.files[c.track];
      const p = pictures.find((x) => x.path === ref.source + '/' + ref.path.join('/'));
      if (p) await kvSet(`cover:${al.id}`, p.pic);
    }
  }
  await kvSet('index', ix);
  current = ix;
  return ix;
}

let current: Index | null = null;

export async function index(): Promise<Index> {
  if (!current) current = (await kvGet<Index>('index')) ?? buildIndex([], await libraryId());
  return current;
}

/** A fetch() for the app's Api class: answers from the browser library. */
export const browserFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method ?? 'GET';
  if (method === 'POST' && /\/api\/scan$/.test(url)) {
    const ix = await scan();
    return new Response(JSON.stringify({ libraries: [{ folder: 'this browser', added: ix.tracks.length }] }), { headers: { 'Content-Type': 'application/json' } });
  }
  return answer(await index(), method, url);
};
