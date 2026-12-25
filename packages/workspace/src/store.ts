/**
 * Local storage for topics.
 *
 * Layout under the app's local data folder (Tauri: appLocalDataDir()/workspace):
 *
 *   workspace.json                         WorkspaceSettings: topic order, chosen AI
 *   topics/<topicId>/topic.json            the Topic document, validated on every read and write
 *   topics/<topicId>/files/<sha256>.<ext>  source and artifact files, content-addressed
 *
 * The store talks to the disk only through FileSystemPort, so the same code runs on Tauri's
 * fs plugin in the app and on an in-memory or Node port in tests.
 */
import {
  defaultSettings,
  fileRefSchema,
  summarize,
  topicIdSchema,
  topicSchema,
  workspaceSettingsSchema,
  type FileMediaType,
  type FileRef,
  type Topic,
  type TopicId,
  type TopicSummary,
  type WorkspaceSettings,
} from "./index.ts";

/** Paths are relative to the workspace root and use forward slashes. */
export interface FileSystemPort {
  /** Resolves null when the file does not exist. */
  readText(path: string): Promise<string | null>;
  /** Replaces the file in one step (write a temp file, then rename) and creates parent folders. */
  writeTextAtomic(path: string, text: string): Promise<void>;
  readBytes(path: string): Promise<Uint8Array | null>;
  /** Creates parent folders. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Names of the entries in a folder, or [] when it does not exist. */
  list(path: string): Promise<string[]>;
  /** Removes a file or folder tree. Does nothing when it does not exist. */
  removeTree(path: string): Promise<void>;
}

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly reason: "invalid_topic" | "missing_topic" | "missing_file" | "corrupt_file",
  ) {
    super(message);
    this.name = "WorkspaceError";
  }
}

export interface WorkspaceStore {
  /**
   * Topics in the student's order (`WorkspaceSettings.topicOrder`), after the topics missing from
   * it, which come first, newest first. Chatting does not reorder the list. Folders whose
   * topic.json is unreadable are reported, never dropped.
   */
  listTopics(): Promise<{ topics: TopicSummary[]; unreadable: string[] }>;
  readTopic(id: TopicId): Promise<Topic | null>;
  /** Validates, then replaces topic.json atomically. Use it to create a topic; change one with updateTopic. */
  writeTopic(topic: Topic): Promise<void>;
  /**
   * Reads the topic, applies `change`, sets updatedAt and writes it back. Updates to one topic run
   * one at a time in call order, so a streaming answer and a dropped file never overwrite each
   * other. Rejects with `missing_topic` when the topic does not exist.
   */
  updateTopic(id: TopicId, change: (topic: Topic) => Topic): Promise<Topic>;
  /**
   * Stores the bytes, then records them with `attach` in the same serialized update. If the
   * update fails the file is left unreferenced, and removeUnusedFiles clears it.
   */
  attachFile(
    id: TopicId,
    bytes: Uint8Array,
    mediaType: FileMediaType,
    attach: (topic: Topic, ref: FileRef) => Topic,
  ): Promise<Topic>;
  /** Deletes files in the topic folder that topic.json no longer cites. Returns their paths. */
  removeUnusedFiles(id: TopicId): Promise<string[]>;
  deleteTopic(id: TopicId): Promise<void>;
  /** Stores bytes under their hash. Writing the same bytes twice returns the same ref. */
  writeFile(topic: TopicId, bytes: Uint8Array, mediaType: FileMediaType): Promise<FileRef>;
  readFile(topic: TopicId, ref: FileRef): Promise<Uint8Array>;
  /** The saved settings, or the defaults when workspace.json is missing or unreadable. */
  readSettings(): Promise<WorkspaceSettings>;
  /** Like updateTopic, for workspace.json: changes run one at a time in call order. */
  updateSettings(
    change: (settings: WorkspaceSettings) => WorkspaceSettings,
  ): Promise<WorkspaceSettings>;
}

const SETTINGS = "workspace.json";

const extensions: Record<FileMediaType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "video/webm": "webm",
  "video/mp4": "mp4",
};

const topicDir = (id: TopicId) => `topics/${topicIdSchema.parse(id)}`;

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseTopic(text: string, where: string): Topic {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new WorkspaceError(`${where} is not valid JSON.`, "invalid_topic");
  }
  const parsed = topicSchema.safeParse(json);
  if (!parsed.success)
    throw new WorkspaceError(`${where} does not match the topic schema.`, "invalid_topic");
  return parsed.data;
}

/** Every FileRef path the topic cites, wherever it sits in the document. */
function citedPaths(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) citedPaths(item, out);
  else if (value && typeof value === "object") {
    const ref = fileRefSchema.safeParse(value);
    if (ref.success) out.add(ref.data.path);
    else for (const item of Object.values(value)) citedPaths(item, out);
  }
  return out;
}

export function createWorkspaceStore(
  fs: FileSystemPort,
  now: () => Date = () => new Date(),
): WorkspaceStore {
  const queues = new Map<string, Promise<unknown>>();
  /** Runs `task` after every earlier task for the same key, whether those succeeded or not. */
  function serialize<T>(id: TopicId | typeof SETTINGS, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(id) ?? Promise.resolve()).then(task, task);
    const settled = run.catch(() => {});
    queues.set(id, settled);
    void settled.then(() => {
      if (queues.get(id) === settled) queues.delete(id);
    });
    return run;
  }

  const store: WorkspaceStore = {
    async listTopics() {
      const topics: TopicSummary[] = [];
      const unreadable: string[] = [];
      for (const name of await fs.list("topics")) {
        const path = `topics/${name}/topic.json`;
        const text = await fs.readText(path);
        try {
          if (text === null) throw new WorkspaceError("missing", "invalid_topic");
          topics.push(summarize(parseTopic(text, path)));
        } catch {
          unreadable.push(name);
        }
      }
      topics.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
      const rank = new Map<string, number>(
        (await store.readSettings()).topicOrder.map((id, index) => [id, index]),
      );
      const unranked = topics.filter((t) => !rank.has(t.id));
      const ranked = topics
        .filter((t) => rank.has(t.id))
        .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
      return { topics: [...unranked, ...ranked], unreadable };
    },

    async readTopic(id) {
      const path = `${topicDir(id)}/topic.json`;
      const text = await fs.readText(path);
      return text === null ? null : parseTopic(text, path);
    },

    async writeTopic(topic) {
      const valid = topicSchema.safeParse(topic);
      if (!valid.success)
        throw new WorkspaceError("The topic does not match the schema.", "invalid_topic");
      await fs.writeTextAtomic(
        `${topicDir(valid.data.id)}/topic.json`,
        JSON.stringify(valid.data, null, 2),
      );
    },

    updateTopic(id, change) {
      return serialize(id, async () => {
        const topic = await store.readTopic(id);
        if (!topic) throw new WorkspaceError("The topic does not exist.", "missing_topic");
        const next = { ...change(topic), id: topic.id, updatedAt: now().toISOString() };
        await store.writeTopic(next);
        return next;
      });
    },

    async attachFile(id, bytes, mediaType, attach) {
      const ref = await store.writeFile(id, bytes, mediaType);
      return store.updateTopic(id, (topic) => attach(topic, ref));
    },

    removeUnusedFiles(id) {
      return serialize(id, async () => {
        const topic = await store.readTopic(id);
        if (!topic) return [];
        const cited = citedPaths(topic);
        const unused = (await fs.list(`${topicDir(id)}/files`))
          .map((n) => `files/${n}`)
          .filter((p) => !cited.has(p));
        for (const path of unused) await fs.removeTree(`${topicDir(id)}/${path}`);
        return unused;
      });
    },

    async deleteTopic(id) {
      await serialize(id, () => fs.removeTree(topicDir(id)));
    },

    async writeFile(topic, bytes, mediaType) {
      const hash = await sha256(bytes);
      const ref = fileRefSchema.parse({
        path: `files/${hash}.${extensions[mediaType]}`,
        mediaType,
        bytes: bytes.byteLength,
        sha256: hash,
      });
      const path = `${topicDir(topic)}/${ref.path}`;
      const existing = await fs.readBytes(path);
      if (!existing || existing.byteLength !== bytes.byteLength) await fs.writeBytes(path, bytes);
      return ref;
    },

    async readFile(topic, ref) {
      const bytes = await fs.readBytes(`${topicDir(topic)}/${fileRefSchema.parse(ref).path}`);
      if (!bytes) throw new WorkspaceError("The file is missing from this topic.", "missing_file");
      if (bytes.byteLength !== ref.bytes || (await sha256(bytes)) !== ref.sha256)
        throw new WorkspaceError("The file changed on disk.", "corrupt_file");
      return bytes;
    },

    async readSettings() {
      const text = await fs.readText(SETTINGS);
      if (text === null) return defaultSettings();
      try {
        return workspaceSettingsSchema.parse(JSON.parse(text));
      } catch {
        // Preferences only: losing them beats refusing to open the workspace.
        return defaultSettings();
      }
    },

    updateSettings(change) {
      return serialize(SETTINGS, async () => {
        const next = workspaceSettingsSchema.parse(change(await store.readSettings()));
        await fs.writeTextAtomic(SETTINGS, JSON.stringify(next, null, 2));
        return next;
      });
    },
  };
  return store;
}
