/**
 * The contract every FileSystemPort must pass (imports vitest; the in-memory port is in memory.ts).
 * Run `fileSystemPortContract` against each real port (Node, Tauri) to prove it behaves like
 * the memory port the rest of the tests rely on.
 */
import { describe, expect, it } from "vitest";
import type { FileSystemPort } from "./store.ts";

export function fileSystemPortContract(name: string, make: () => Promise<FileSystemPort>) {
  describe(`FileSystemPort contract: ${name}`, () => {
    it("reads back text and bytes and reports missing files as null", async () => {
      const fs = await make();
      expect(await fs.readText("a/b.json")).toBeNull();
      await fs.writeTextAtomic("a/b.json", '{"x":1}');
      expect(await fs.readText("a/b.json")).toBe('{"x":1}');
      await fs.writeTextAtomic("a/b.json", '{"x":2}');
      expect(await fs.readText("a/b.json")).toBe('{"x":2}');
      await fs.writeBytes("a/c/d.bin", new Uint8Array([1, 2, 3]));
      expect(Array.from((await fs.readBytes("a/c/d.bin")) ?? [])).toEqual([1, 2, 3]);
    });

    it("lists direct children and removes trees idempotently", async () => {
      const fs = await make();
      expect(await fs.list("topics")).toEqual([]);
      await fs.writeTextAtomic("topics/one/topic.json", "{}");
      await fs.writeBytes("topics/two/files/x.png", new Uint8Array([9]));
      expect((await fs.list("topics")).sort()).toEqual(["one", "two"]);
      await fs.removeTree("topics/one");
      await fs.removeTree("topics/one");
      expect(await fs.list("topics")).toEqual(["two"]);
      expect(await fs.readText("topics/one/topic.json")).toBeNull();
    });
  });
}
