/**
 * One store-backed controller shared by all three layouts, so the layouts differ only in how they
 * arrange the same state. Everything goes through the real contract in packages/workspace: the Zod
 * schemas, createWorkspaceStore and the in-memory port from testing.ts.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import {
  artifactIdSchema,
  itemIdSchema,
  newTopic,
  type Artifact,
  type FileRef,
  type Source,
  type Topic,
  type TopicId,
  type TopicSummary,
} from "@workspace/index.ts";
import { createWorkspaceStore } from "@workspace/store.ts";
import { memoryFileSystem } from "@workspace/memory.ts";
import { diagramText, makeDiagramScene, streamAnswer } from "./ai-stub.ts";
import { ingestFile } from "./ingest.ts";

type Chat = Extract<Artifact, { kind: "chat" }>;
type Diagram = Extract<Artifact, { kind: "diagram" }>;

export interface Workspace {
  topics: TopicSummary[];
  topic: Topic | null;
  chat: Chat | null;
  diagrams: Diagram[];
  /** The answer so far while it streams, or null when nothing is streaming. */
  draft: string | null;
  drawing: boolean;
  /** A plain-language sentence about what just happened, for a live region. */
  notice: string;
  createTopic(title: string): Promise<boolean>;
  selectTopic(id: TopicId): Promise<void>;
  addFiles(files: File[]): Promise<void>;
  ask(question: string): Promise<boolean>;
  makeDiagram(): Promise<void>;
  saveNotes(markdown: string): Promise<void>;
  readFileUrl(ref: FileRef): Promise<string>;
}

const Ctx = createContext<Workspace | null>(null);
export const useWorkspace = () => {
  const ws = useContext(Ctx);
  if (!ws) throw new Error("useWorkspace needs <WorkspaceProvider>");
  return ws;
};

const now = () => new Date().toISOString();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => createWorkspaceStore(memoryFileSystem()), []);
  const [topics, setTopics] = useState<TopicSummary[]>([]);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [notice, setNotice] = useState("");
  /** The store has no update(): every change is read, edit, write the whole topic. Queue them. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const refresh = useCallback(
    async (id: TopicId) => {
      setTopics((await store.listTopics()).topics);
      setTopic(await store.readTopic(id));
    },
    [store],
  );

  const mutate = useCallback(
    (id: TopicId, edit: (t: Topic) => Topic) => {
      const run = queue.current.then(async () => {
        const current = await store.readTopic(id);
        if (!current) throw new Error("Topic is gone");
        await store.writeTopic({ ...edit(current), updatedAt: now() });
        await refresh(id);
      });
      queue.current = run.catch(() => undefined);
      return run;
    },
    [store, refresh],
  );

  const createTopic = useCallback(
    async (title: string) => {
      if (!title.trim()) {
        setNotice("Give your topic a name first.");
        return false;
      }
      const fresh = newTopic(title.trim());
      await store.writeTopic(fresh);
      await refresh(fresh.id);
      setNotice(`Made a new topic called ${fresh.title}.`);
      return true;
    },
    [store, refresh],
  );

  const selectTopic = useCallback((id: TopicId) => refresh(id), [refresh]);

  const addFiles = useCallback(
    async (files: File[]) => {
      if (!topic) return setNotice("Make a topic first, then add your files.");
      const added: Source[] = [];
      const problems: string[] = [];
      for (const file of files) {
        const result = await ingestFile(store, topic.id, file);
        if ("source" in result) added.push(result.source);
        else problems.push(result.problem);
      }
      if (added.length) await mutate(topic.id, (t) => ({ ...t, sources: [...t.sources, ...added] }));
      const ok = added.length ? `Added ${added.length} ${added.length === 1 ? "file" : "files"}. ` : "";
      setNotice(ok + problems.join(" "));
    },
    [store, topic, mutate],
  );

  const ask = useCallback(
    async (question: string) => {
      const text = question.trim();
      if (!topic || !text) return false;
      const chatId = artifactIdSchema.parse(topic.artifacts.find((a) => a.kind === "chat")?.id ?? crypto.randomUUID());
      const sourceIds = topic.sources.map((s) => s.id);
      await mutate(topic.id, (t) => {
        const userMessage = {
          id: itemIdSchema.parse(crypto.randomUUID()),
          role: "user" as const,
          text,
          createdAt: now(),
          attachments: [],
        };
        const existing = t.artifacts.find((a): a is Chat => a.id === chatId);
        const chat: Chat = existing
          ? { ...existing, sourceIds, updatedAt: now(), messages: [...existing.messages, userMessage] }
          : { id: chatId, kind: "chat", title: "Chat", createdAt: now(), updatedAt: now(), sourceIds, messages: [userMessage] };
        return { ...t, artifacts: [...t.artifacts.filter((a) => a.id !== chatId), chat] };
      });
      let answer = "";
      setDraft("");
      for await (const piece of streamAnswer(text)) setDraft((answer += piece));
      await mutate(topic.id, (t) => ({
        ...t,
        artifacts: t.artifacts.map((a) =>
          a.id === chatId && a.kind === "chat"
            ? {
                ...a,
                updatedAt: now(),
                messages: [
                  ...a.messages,
                  {
                    id: itemIdSchema.parse(crypto.randomUUID()),
                    role: "assistant" as const,
                    text: answer,
                    createdAt: now(),
                    // The contract has no "stub" provider, so the fake pretends to be claude.
                    provider: "claude" as const,
                    status: "complete" as const,
                  },
                ],
              }
            : a,
        ),
      }));
      setDraft(null);
      return true;
    },
    [topic, mutate],
  );

  const makeDiagram = useCallback(async () => {
    if (!topic) return;
    setDrawing(true);
    setNotice("Drawing your diagram…");
    await sleep(400);
    const diagram: Diagram = {
      id: artifactIdSchema.parse(crypto.randomUUID()),
      kind: "diagram",
      title: "How the mitochondria makes energy",
      createdAt: now(),
      updatedAt: now(),
      sourceIds: topic.sources.map((s) => s.id),
      scene: { elements: makeDiagramScene() },
      origin: { format: "skeleton", text: diagramText },
    };
    await mutate(topic.id, (t) => ({ ...t, artifacts: [...t.artifacts, diagram] }));
    setDrawing(false);
    setNotice("Your diagram is ready.");
  }, [topic, mutate]);

  const saveNotes = useCallback(
    async (markdown: string) => {
      if (!topic) return;
      await mutate(topic.id, (t) => {
        const notes = t.artifacts.find((a) => a.kind === "notes");
        if (notes) return { ...t, artifacts: t.artifacts.map((a) => (a === notes ? { ...notes, markdown, updatedAt: now() } : a)) };
        const created: Artifact = {
          id: artifactIdSchema.parse(crypto.randomUUID()),
          kind: "notes",
          title: "Notes",
          createdAt: now(),
          updatedAt: now(),
          sourceIds: [],
          markdown,
        };
        return { ...t, artifacts: [...t.artifacts, created] };
      });
    },
    [topic, mutate],
  );

  const readFileUrl = useCallback(
    async (ref: FileRef) => {
      if (!topic) throw new Error("No topic");
      const bytes = await store.readFile(topic.id, ref);
      return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: ref.mediaType }));
    },
    [store, topic],
  );

  const value: Workspace = {
    topics,
    topic,
    chat: topic?.artifacts.find((a): a is Chat => a.kind === "chat") ?? null,
    diagrams: topic?.artifacts.filter((a): a is Diagram => a.kind === "diagram") ?? [],
    draft,
    drawing,
    notice,
    createTopic,
    selectTopic,
    addFiles,
    ask,
    makeDiagram,
    saveNotes,
    readFileUrl,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
