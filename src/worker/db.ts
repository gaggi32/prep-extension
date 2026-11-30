// What was collected, in IndexedDB on this device, so that nothing is lost
// when the browser stops the service worker.

import { placeOf, type Item } from '../core/items';

const NAME = 'prep';
const VERSION = 1;

let opened: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { keyPath: 'id' });
      request.result.createObjectStore('blobs');
    };
    request.onsuccess = () => {
      // Another version of the extension wants to change it.
      request.result.onversionchange = () => {
        request.result.close();
        opened = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opened = null;
      reject(request.error);
    };
  });
  return opened;
}

type Stores = { items: IDBObjectStore; blobs: IDBObjectStore };

/** All of it lands, or none does. */
async function run<T>(mode: IDBTransactionMode, work: (stores: Stores) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['items', 'blobs'], mode);
    const request = work({ items: tx.objectStore('items'), blobs: tx.objectStore('blobs') });
    tx.oncomplete = () => resolve((request ? request.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function listItems(): Promise<Item[]> {
  const items = await run<Item[]>('readonly', ({ items }) => items.getAll());
  return items.sort((a, b) => a.at - b.at);
}

export const getItem = (id: string) => run<Item | undefined>('readonly', ({ items }) => items.get(id));
export const getBlob = (id: string) => run<Blob | undefined>('readonly', ({ blobs }) => blobs.get(id));

export type Found = { item: Item; data?: Blob };

/** Add items in their order, with their content where it is known. */
export async function addItems(found: Found[]): Promise<void> {
  const now = Date.now();
  await run<void>('readwrite', ({ items, blobs }) => {
    found.forEach(({ item, data }, i) => {
      items.put({ ...item, at: placeOf(now, i), stored: data !== undefined, size: data?.size ?? item.size });
      if (data) blobs.put(data, item.id);
    });
  });
}

/** Change items that are still there; `data` is kept with the one it belongs to. */
export async function changeItems(ids: string[], changes: Partial<Item>, data?: Blob): Promise<void> {
  await run<void>('readwrite', ({ items, blobs }) => {
    for (const id of ids) {
      const read = items.get(id) as IDBRequest<Item | undefined>;
      read.onsuccess = () => {
        if (!read.result) return;
        items.put({ ...read.result, ...changes, id });
        if (data) blobs.put(data, id);
      };
    }
  });
}

/** Once sent, only what the list shows is needed. */
export async function forgetContent(id: string): Promise<void> {
  await run<void>('readwrite', ({ blobs }) => void blobs.delete(id));
}

export async function removeItems(ids: string[]): Promise<void> {
  await run<void>('readwrite', ({ items, blobs }) => {
    for (const id of ids) {
      items.delete(id);
      blobs.delete(id);
    }
  });
}
