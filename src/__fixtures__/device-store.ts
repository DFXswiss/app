import type { KeyValueStore } from '@dfx.swiss/wallet';
import { deserialize, serialize } from 'v8';

// The device's store of @dfx.swiss/wallet (`createDefaultKeyValueStore`) for tests: like IndexedDB it keeps structured
// clones, survives the page and is the same one for every tab. `fails` makes every call reject, as a browser does that
// refuses the storage.
export class DeviceStore implements KeyValueStore {
  fails = false;
  readonly data = new Map<string, Map<string, Buffer>>();

  private entries(namespace: string): Map<string, Buffer> {
    if (this.fails) throw new Error('storage refused');
    const entries = this.data.get(namespace) ?? new Map<string, Buffer>();
    this.data.set(namespace, entries);
    return entries;
  }

  async get<T = unknown>(namespace: string, key: string): Promise<T | undefined> {
    const value = this.entries(namespace).get(key);
    return value === undefined ? undefined : (deserialize(value) as T);
  }

  async set(namespace: string, key: string, value: unknown): Promise<void> {
    this.entries(namespace).set(key, serialize(value));
  }

  async delete(namespace: string, key: string): Promise<void> {
    this.entries(namespace).delete(key);
  }

  async keys(namespace: string): Promise<string[]> {
    return [...this.entries(namespace).keys()].sort();
  }

  async clear(namespace: string): Promise<void> {
    this.entries(namespace).clear();
  }
}
