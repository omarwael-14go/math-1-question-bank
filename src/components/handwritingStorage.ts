/**
 * Per-question handwriting persistence, on the visitor's own device.
 *
 * Strokes are stored as compact binary (simplified + quantized points,
 * delta + varint encoded, base64) — a full question's working is a few
 * KB, not an image. Primary storage is IndexedDB (large capacity);
 * if it is unavailable we fall back to localStorage with a tighter cap.
 * Total storage is capped: when over the cap, the oldest questions'
 * handwriting is evicted first. Every failure degrades silently to an
 * in-visit board — saving must never break solving.
 */

/** Standard base64 (same encoding the strokes were always stored in). */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export interface SavedPoint {
  x: number;
  y: number;
}
export interface SavedStroke {
  color: string;
  width: number;
  erase: boolean;
  points: SavedPoint[];
}
/** Zoom/pan saved device-independently: zoom relative to 100%, and the
 * world point at the centre of the board box. */
export interface SavedView {
  zoom: number;
  cx: number;
  cy: number;
}
export interface SavedBoard {
  strokes: SavedStroke[];
  view: SavedView | null;
  updatedAt: number;
}

const COLORS = ["#131315", "#2f5aa8", "#b04a9e"];
const WORLD_W = 3600;
const WORLD_H = 2600;

/** Caps on total encoded handwriting kept on the device. */
const IDB_CAP_BYTES = 12 * 1024 * 1024;
const LS_CAP_BYTES = 3_200_000;
const LS_PREFIX = "math1-handwriting:v1:";
const DB_NAME = "math1-handwriting";
const DB_STORE = "boards";

/* ------------------------------------------------------------------ */
/* Encoding: simplify (Ramer–Douglas–Peucker) → quantize to integer   */
/* world units → delta + zigzag varints → base64.                     */
/* ------------------------------------------------------------------ */

function simplify(points: SavedPoint[], epsilon: number): SavedPoint[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const seg = stack.pop();
    if (!seg) break;
    const [start, end] = seg;
    const a = points[start];
    const b = points[end];
    if (!a || !b || end <= start + 1) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    let maxDist = 0;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      if (!p) continue;
      const dist =
        len === 0
          ? Math.hypot(p.x - a.x, p.y - a.y)
          : Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }
    if (maxIdx > 0 && maxDist > epsilon) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

class ByteWriter {
  bytes: number[] = [];
  varint(n: number) {
    let v = Math.max(0, Math.floor(n));
    do {
      let byte = v % 128;
      v = Math.floor(v / 128);
      if (v > 0) byte += 128;
      this.bytes.push(byte);
    } while (v > 0);
  }
  zigzag(n: number) {
    this.varint(n >= 0 ? n * 2 : -n * 2 - 1);
  }
}

class ByteReader {
  pos = 0;
  constructor(private bytes: Uint8Array) {}
  varint(): number {
    let result = 0;
    let shift = 1;
    for (let i = 0; i < 6; i++) {
      const byte = this.bytes[this.pos++];
      if (byte === undefined) throw new Error("truncated");
      result += (byte % 128) * shift;
      if (byte < 128) return result;
      shift *= 128;
    }
    throw new Error("varint too long");
  }
  zigzag(): number {
    const v = this.varint();
    return v % 2 === 0 ? v / 2 : -(v + 1) / 2;
  }
  get done() {
    return this.pos >= this.bytes.length;
  }
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeStrokes(strokes: SavedStroke[]): string {
  const w = new ByteWriter();
  w.varint(1); // format version
  w.varint(strokes.length);
  for (const stroke of strokes) {
    const colorIdx = Math.max(0, COLORS.indexOf(stroke.color));
    w.varint(colorIdx + (stroke.erase ? 8 : 0));
    w.varint(Math.round(Math.min(600, Math.max(0.1, stroke.width)) * 10));
    const simplified = simplify(stroke.points, stroke.erase ? 6 : 1.2);
    const quantized: SavedPoint[] = [];
    for (const p of simplified) {
      const q = {
        x: Math.round(Math.min(WORLD_W, Math.max(0, p.x))),
        y: Math.round(Math.min(WORLD_H, Math.max(0, p.y))),
      };
      const last = quantized[quantized.length - 1];
      if (!last || last.x !== q.x || last.y !== q.y) quantized.push(q);
    }
    if (quantized.length === 0 && simplified.length > 0) {
      const p = simplified[0];
      if (p) quantized.push({ x: Math.round(p.x), y: Math.round(p.y) });
    }
    w.varint(quantized.length);
    let px = 0;
    let py = 0;
    quantized.forEach((p, i) => {
      if (i === 0) {
        w.varint(p.x);
        w.varint(p.y);
      } else {
        w.zigzag(p.x - px);
        w.zigzag(p.y - py);
      }
      px = p.x;
      py = p.y;
    });
  }
  return bytesToBase64(new Uint8Array(w.bytes));
}

export function decodeStrokes(text: string): SavedStroke[] {
  const r = new ByteReader(base64ToBytes(text));
  const version = r.varint();
  if (version !== 1) throw new Error("unknown handwriting format");
  const count = r.varint();
  if (count > 4000) throw new Error("too many strokes");
  const strokes: SavedStroke[] = [];
  for (let s = 0; s < count; s++) {
    const header = r.varint();
    const erase = header >= 8;
    const color = COLORS[header % 8] ?? COLORS[0] ?? "#131315";
    const width = Math.min(600, Math.max(0.1, r.varint() / 10));
    const pointCount = r.varint();
    if (pointCount > 40000) throw new Error("too many points");
    const points: SavedPoint[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < pointCount; i++) {
      if (i === 0) {
        x = r.varint();
        y = r.varint();
      } else {
        x += r.zigzag();
        y += r.zigzag();
      }
      points.push({
        x: Math.min(WORLD_W, Math.max(0, x)),
        y: Math.min(WORLD_H, Math.max(0, y)),
      });
    }
    if (points.length > 0) strokes.push({ color, width, erase, points });
  }
  if (!r.done) throw new Error("trailing bytes");
  return strokes;
}

/* ------------------------------------------------------------------ */
/* Storage backends                                                    */
/* ------------------------------------------------------------------ */

interface StoredRecord {
  id: string;
  updatedAt: number;
  /** Encoded strokes (base64). Empty string = view-only record. */
  data: string;
  view: SavedView | null;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let idbBroken = false;

function openDb(): Promise<IDBDatabase> {
  if (idbBroken || typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(DB_STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        idbBroken = true;
        dbPromise = null;
        reject(request.error ?? new Error("IndexedDB open failed"));
      };
      request.onblocked = () => {
        idbBroken = true;
        dbPromise = null;
        reject(new Error("IndexedDB blocked"));
      };
    });
  }
  return dbPromise;
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB error"));
  });
}

async function idbGet(id: string): Promise<StoredRecord | null> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, "readonly");
  const record = await idbRequest(
    tx.objectStore(DB_STORE).get(id) as IDBRequest<StoredRecord | undefined>,
  );
  return record ?? null;
}

async function idbPut(record: StoredRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, "readwrite");
  await idbRequest(tx.objectStore(DB_STORE).put(record));
}

async function idbDelete(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, "readwrite");
  await idbRequest(tx.objectStore(DB_STORE).delete(id));
}

async function idbAll(): Promise<StoredRecord[]> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, "readonly");
  return idbRequest(tx.objectStore(DB_STORE).getAll() as IDBRequest<StoredRecord[]>);
}

async function idbClear(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(DB_STORE, "readwrite");
  await idbRequest(tx.objectStore(DB_STORE).clear());
}

/* localStorage fallback (tighter cap; also where records land if
 * IndexedDB is unavailable, e.g. some private-browsing modes). */

function lsGet(id: string): StoredRecord | null {
  try {
    const raw = window.localStorage.getItem(LS_PREFIX + id);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRecord>;
    if (typeof parsed.data !== "string") return null;
    return {
      id,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
      data: parsed.data,
      view: parsed.view ?? null,
    };
  } catch {
    return null;
  }
}

function lsAll(): StoredRecord[] {
  const records: StoredRecord[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(LS_PREFIX)) {
        const record = lsGet(key.slice(LS_PREFIX.length));
        if (record) records.push(record);
      }
    }
  } catch {
    // Storage unavailable.
  }
  return records;
}

function lsPut(record: StoredRecord): void {
  window.localStorage.setItem(
    LS_PREFIX + record.id,
    JSON.stringify({ updatedAt: record.updatedAt, data: record.data, view: record.view }),
  );
}

function lsDelete(id: string): void {
  try {
    window.localStorage.removeItem(LS_PREFIX + id);
  } catch {
    // Storage unavailable.
  }
}

function lsClear(): void {
  for (const record of lsAll()) lsDelete(record.id);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Epoch guard for full reset: clearing bumps the epoch synchronously,
 * so a board mounted before the reset cannot re-save its (now deleted)
 * handwriting when it unmounts. Boards mounted after the reset carry
 * the new epoch and save normally.
 */
let currentEpoch = 0;
export function handwritingEpoch(): number {
  return currentEpoch;
}

function recordBytes(record: StoredRecord): number {
  return record.data.length + 64;
}

/** Evict oldest questions' handwriting until total fits the cap. */
async function enforceCap(keepId: string): Promise<void> {
  try {
    const records = await idbAll();
    let total = records.reduce((n, r) => n + recordBytes(r), 0);
    if (total <= IDB_CAP_BYTES) return;
    const oldestFirst = records
      .filter((r) => r.id !== keepId)
      .sort((a, b) => a.updatedAt - b.updatedAt);
    for (const record of oldestFirst) {
      if (total <= IDB_CAP_BYTES) break;
      await idbDelete(record.id);
      total -= recordBytes(record);
    }
  } catch {
    // Cap enforcement is best-effort.
  }
}

function enforceLsCap(keepId: string): void {
  const records = lsAll();
  let total = records.reduce((n, r) => n + recordBytes(r), 0);
  if (total <= LS_CAP_BYTES) return;
  const oldestFirst = records
    .filter((r) => r.id !== keepId)
    .sort((a, b) => a.updatedAt - b.updatedAt);
  for (const record of oldestFirst) {
    if (total <= LS_CAP_BYTES) break;
    lsDelete(record.id);
    total -= recordBytes(record);
  }
}

export async function loadHandwriting(id: string): Promise<SavedBoard | null> {
  let record: StoredRecord | null = null;
  try {
    record = await idbGet(id);
  } catch {
    record = null;
  }
  if (!record) record = lsGet(id);
  if (!record) return null;
  try {
    return {
      strokes: record.data ? decodeStrokes(record.data) : [],
      view: record.view,
      updatedAt: record.updatedAt,
    };
  } catch {
    // Corrupt record: drop it rather than break the board.
    void deleteHandwriting(id);
    return null;
  }
}

export async function saveHandwriting(
  id: string,
  strokes: SavedStroke[],
  view: SavedView | null,
  epoch: number,
): Promise<void> {
  if (epoch !== currentEpoch) return;
  if (strokes.length === 0) {
    await deleteHandwriting(id, epoch);
    return;
  }
  const record: StoredRecord = {
    id,
    updatedAt: Date.now(),
    data: encodeStrokes(strokes),
    view,
  };
  try {
    await idbPut(record);
    lsDelete(id); // in case an older fallback copy exists
    await enforceCap(id);
    return;
  } catch (error) {
    // Quota pressure: evict the oldest half and retry once.
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      try {
        const records = (await idbAll())
          .filter((r) => r.id !== id)
          .sort((a, b) => a.updatedAt - b.updatedAt);
        for (const old of records.slice(0, Math.ceil(records.length / 2))) {
          await idbDelete(old.id);
        }
        await idbPut(record);
        return;
      } catch {
        // Fall through to localStorage.
      }
    }
  }
  // IndexedDB unavailable or still failing: localStorage with its cap.
  try {
    enforceLsCap(id);
    lsPut(record);
  } catch {
    // Quota: evict oldest and retry once, then give up silently.
    try {
      const oldestFirst = lsAll()
        .filter((r) => r.id !== id)
        .sort((a, b) => a.updatedAt - b.updatedAt);
      for (const old of oldestFirst.slice(0, Math.ceil(oldestFirst.length / 2))) {
        lsDelete(old.id);
      }
      lsPut(record);
    } catch {
      // Saving is best-effort; the board keeps working for this visit.
    }
  }
}

export async function deleteHandwriting(id: string, epoch?: number): Promise<void> {
  if (epoch !== undefined && epoch !== currentEpoch) return;
  lsDelete(id);
  try {
    await idbDelete(id);
  } catch {
    // Already gone from the fallback; nothing else to do.
  }
}

/**
 * Delete every question's saved handwriting (full reset). Bumps the
 * epoch synchronously and returns it, so the caller can hand the new
 * epoch to boards mounted after the reset.
 */
export function clearAllHandwriting(): number {
  currentEpoch += 1;
  lsClear();
  void idbClear().catch(() => {
    // Best-effort; epoch guard still stops stale boards re-saving.
  });
  return currentEpoch;
}
