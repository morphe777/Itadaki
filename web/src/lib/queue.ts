import { useSyncExternalStore } from 'react';
import { ApiError, request, type ShoppingItem, type ShoppingList } from './api';
import { isOffline, onNetwork, setOffline } from './net';

/** R-OFF-01: what is done on a phone is kept on it until the server has it: in order, one at a time, across a lost
 * network or a closed app. What takes long (the AI reads a recipe) has its own line, so that nothing waits for it. */
export type Tag =
  | { kind: 'bought'; week: number; item: number; bought: boolean }
  | { kind: 'received'; week: number; items: number[]; received: boolean }
  | { kind: 'line'; week: number; name: string }
  | { kind: 'next'; name: string }
  | { kind: 'idea'; name: string }
  | { kind: 'photo'; name: string }
  | { kind: 'recipe'; name: string }
  | { kind: 'link'; name: string };

export interface Op {
  at: number;
  slow: boolean;
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  json?: unknown;
  photo?: { type: string; data: ArrayBuffer };
  tag: Tag;
  /** A long call was sent: never sent twice, it costs an AI call. */
  sent?: boolean;
  tries?: number;
}

export interface Handlers {
  done: (op: Op, result: unknown) => void;
  failed: (op: Op, error: Error) => void;
  /** Sent, but the answer never came. */
  unsure: (op: Op) => void;
}

const STORE = 'ops';
let ops: Op[] = [];
let shown: Op[] = []; // the same, once written on the phone: what the screen says is kept is really kept
let handlers: Handlers | null = null;
let base: IDBDatabase | null = null;
const busy = { quick: false, slow: false };
const listeners = new Set<() => void>();
const QUICK = 10_000; // ms: past that, a shop without network
const PHOTO = 60_000;
const AT_ONCE = 5_000; // a call lost faster than that never left the phone

const show = () => {
  shown = ops;
  for (const l of listeners) l();
};

const changed = (next: Op[]) => {
  ops = next;
  show();
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('itadaki', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'at' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Written on the phone; without storage (private browsing), the queue lives as long as the page. */
function store(act: (s: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve) => {
    if (!base) return resolve();
    try {
      const tx = base.transaction(STORE, 'readwrite');
      act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onabort = () => {
        console.warn('not kept on this device', tx.error);
        resolve();
      };
    } catch (e) {
      console.warn('not kept on this device', e);
      resolve();
    }
  });
}

/** Once logged in: what was left the last time, then what comes. */
export async function startQueue(h: Handlers): Promise<void> {
  const first = handlers === null;
  handlers = h;
  if (!first) return;
  try {
    base = await open();
    const kept = await new Promise<Op[]>((resolve, reject) => {
      const r = (base as IDBDatabase).transaction(STORE).objectStore(STORE).getAll();
      r.onsuccess = () => resolve(r.result as Op[]);
      r.onerror = () => reject(r.error);
    });
    const known = new Set(ops.map((o) => o.at));
    await store((s) => {
      for (const o of ops) s.put(o);
    });
    changed([...kept.filter((o) => !known.has(o.at)), ...ops].sort((a, b) => a.at - b.at));
  } catch (e) {
    console.warn('no storage on this device', e);
  }
  onNetwork(() => !isOffline() && pump());
  window.addEventListener('online', pump);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && pump());
  window.setInterval(() => ops.length > 0 && pump(), 15_000);
  pump();
}

export function enqueue(op: Omit<Op, 'at'>) {
  const at = Math.max(Date.now(), (ops.at(-1)?.at ?? 0) + 1);
  const next = { ...op, at };
  // Ticked then unticked before it left: only the last word counts. What is on its way is left alone.
  const mine = op.tag;
  const leaving = busy.quick && ops.find((o) => !o.slow);
  const old =
    mine.kind === 'bought'
      ? ops.filter((o) => o !== leaving && o.tag.kind === 'bought' && o.tag.item === mine.item)
      : [];
  ops = [...ops.filter((o) => !old.includes(o)), next];
  store((s) => {
    for (const o of old) s.delete(o.at);
    s.put(next);
  }).then(() => {
    show();
    pump();
  });
}

async function drop(op: Op) {
  await store((s) => s.delete(op.at));
  changed(ops.filter((o) => o.at !== op.at));
}

const update = (op: Op, data: Partial<Op>) => {
  const next = { ...op, ...data };
  changed(ops.map((o) => (o.at === op.at ? next : o)));
  return store((s) => s.put(next)).then(() => next);
};

function pump() {
  run(false);
  run(true);
}

/** Whether the line goes on with what follows. */
async function one(op: Op, h: Handlers): Promise<boolean> {
  if (op.sent) {
    await drop(op);
    h.unsure(op);
    return true;
  }
  const started = Date.now();
  let now = op;
  if (op.slow) now = await update(op, { sent: true });
  try {
    const body = op.photo ? new Blob([op.photo.data], { type: op.photo.type }) : op.json;
    const signal = op.slow ? undefined : AbortSignal.timeout(op.photo ? PHOTO : QUICK);
    const result = await request<unknown>(op.method, op.path, body, signal);
    h.done(op, result); // before it leaves the queue: the screen never goes back to what it was
    await drop(op);
    return true;
  } catch (e) {
    const error = e as Error;
    // Said by Itadaki itself, not by a proxy in front of it while it restarts.
    const answered = error instanceof ApiError && (error.said || error.status < 500);
    if (error instanceof ApiError && error.status === 401) {
      await update(now, { sent: false });
      return false; // after the next login
    }
    const tries = (op.tries ?? 0) + 1;
    if (answered || (error instanceof ApiError && error.status === 500 && tries >= 3)) {
      await drop(op);
      h.failed(op, error);
      return true;
    }
    if (op.slow && Date.now() - started > AT_ONCE) return true; // `sent`: said at the next turn
    await update(now, { sent: false, tries: error instanceof ApiError ? tries : op.tries });
    setOffline(true);
    return false;
  }
}

async function run(slow: boolean) {
  const line = slow ? 'slow' : 'quick';
  if (busy[line] || !handlers) return;
  busy[line] = true;
  try {
    for (;;) {
      const op = ops.find((o) => o.slow === slow);
      if (!op || !(await one(op, handlers))) break;
    }
  } finally {
    busy[line] = false;
  }
}

export const useQueue = (): Op[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => shown,
  );

/** The list as it will be once everything waiting has been sent. */
export function withQueue(list: ShoppingList, waiting: Pick<Op, 'at' | 'tag'>[]): ShoppingList {
  let items = list.items;
  let received = list.received_at;
  for (const { at, tag } of waiting) {
    if (!('week' in tag) || tag.week !== list.week_id) continue;
    if (tag.kind === 'bought')
      items = items.map((i) => (i.id === tag.item ? { ...i, bought: tag.bought } : i));
    else if (tag.kind === 'received') {
      items = items.map((i) => ({ ...i, bought: tag.items.includes(i.id) }));
      received = tag.received ? (received ?? new Date(at).toISOString()) : null;
    } else if (!items.some((i) => !i.bought && i.name.toLowerCase() === tag.name.toLowerCase()))
      items = [...items, unsent(at, tag.name)];
  }
  return { ...list, items, received_at: received };
}

/** A line the server does not know yet: its id is negative. */
const unsent = (at: number, name: string): ShoppingItem => ({
  id: -at,
  name,
  quantity: null,
  unit: '',
  category: '',
  origin: 'notepad',
  detail: '',
  bought: false,
});
