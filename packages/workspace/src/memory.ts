/** An in-memory FileSystemPort for tests, demos and prototypes. Safe to load in a browser. */
import type { FileSystemPort } from "./store.ts";

export function memoryFileSystem(): FileSystemPort & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  return {
    files,
    async readText(path) {
      const bytes = files.get(path);
      return bytes ? decoder.decode(bytes) : null;
    },
    async writeTextAtomic(path, text) {
      files.set(path, encoder.encode(text));
    },
    async readBytes(path) {
      const bytes = files.get(path);
      return bytes ? bytes.slice() : null;
    },
    async writeBytes(path, bytes) {
      files.set(path, bytes.slice());
    },
    async list(path) {
      const prefix = `${path}/`;
      const names = new Set<string>();
      for (const key of files.keys())
        if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split("/")[0]!);
      return [...names];
    },
    async removeTree(path) {
      for (const key of [...files.keys()])
        if (key === path || key.startsWith(`${path}/`)) files.delete(key);
    },
  };
}
