/**
 * Where downloaded files go. On a computer with Chrome or Edge (website or installed app) the admin can pick a
 * folder once on the Downloads page; every Excel/text file is then saved straight into it. Elsewhere, or if no
 * folder is picked, files go to the browser's own Downloads folder as before.
 * The folder is remembered in this browser (IndexedDB); Chrome may ask once per session to allow access again.
 */
type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: "readwrite" }) => Promise<Dir> };

export const folderSupported = typeof window !== "undefined" && "showDirectoryPicker" in window;
const DB = "payverve-files", STORE = "kv", KEY = "download-folder";

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise<T>((res, rej) => { const q = fn(d.transaction(STORE, mode).objectStore(STORE)); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); });
  } catch { return undefined; }
}
const getDir = () => idb<Dir>("readonly", (s) => s.get(KEY));

/** Name of the chosen folder, or null when files go to the browser's Downloads folder. */
export async function folderName() { return (await getDir())?.name ?? null; }

/** Ask the admin to pick a folder. Returns its name, or null if they cancelled. */
export async function chooseFolder() {
  try {
    const dir = await (window as PickerWindow).showDirectoryPicker!({ id: "payverve-downloads", mode: "readwrite" });
    await idb("readwrite", (s) => s.put(dir, KEY));
    return dir.name;
  } catch { return null; }
}
export async function clearFolder() { await idb("readwrite", (s) => s.delete(KEY)); }

/** "Report.xlsx" → "Report (1).xlsx" … so an existing file is never overwritten. */
async function freeName(dir: Dir, name: string) {
  const dot = name.lastIndexOf("."); const base = dot > 0 ? name.slice(0, dot) : name; const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 0; i < 500; i++) {
    const n = i ? `${base} (${i})${ext}` : name;
    try { await dir.getFileHandle(n); } catch { return n; } // not found → free
  }
  return `${base}-${Date.now()}${ext}`;
}

function browserDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click(); a.remove(); // attached: some app windows ignore the name otherwise
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Save a file: into the chosen folder when there is one (and access is allowed), else a normal download. */
export async function saveFile(blob: Blob, name: string): Promise<{ folder: string | null; name: string }> {
  const dir = await getDir();
  if (dir) {
    try {
      let p = await dir.queryPermission({ mode: "readwrite" });
      if (p !== "granted") p = await dir.requestPermission({ mode: "readwrite" });
      if (p === "granted") {
        const n = await freeName(dir, name);
        const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
        await w.write(blob); await w.close();
        window.dispatchEvent(new CustomEvent("payverve-saved", { detail: { folder: dir.name, name: n } }));
        return { folder: dir.name, name: n };
      }
    } catch { /* folder moved/deleted or access refused: fall back to a normal download */ }
  }
  browserDownload(blob, name);
  return { folder: null, name };
}
