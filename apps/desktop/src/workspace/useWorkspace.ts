/**
 * The workspace controller: topics, the open topic, files and the chat, all through the store.
 *
 * Everything the app does to a topic goes through `store.updateTopic`, which runs one change at a
 * time per topic, so a streaming answer, a dropped file and a rename never overwrite each other.
 * Answers are saved while they arrive (at most every SAVE_EVERY_MS), so a reload keeps what had
 * come in and `settleInterrupted` marks it as cut off.
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ask, type AiError, type AskRequest, type Dirs, type Spawn } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import {
  newTopic,
  type ItemId,
  type ProviderId,
  type Topic,
  type TopicId,
  type TopicSummary,
} from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";
import { ingestFile, ingestText, type IncomingFile } from "@screen-buddy/workspace/ingest";
import {
  settleInterrupted,
  startExchange,
  updateAnswer,
  type AssistantMessage,
} from "@screen-buddy/workspace/chat";
import { copy } from "../wizard/messages";
import { prepareAttachments } from "./attachments";

export type WorkspaceDeps = {
  store: WorkspaceStore;
  /** Runs one AI CLI process. Tests pass one that replays a recorded transcript. */
  spawn: Spawn;
  prepareDirs(provider: ProviderId): Promise<Dirs>;
  /** The AIs installed on this computer, in the app's usual order. */
  findProviders(): Promise<ProviderId[]>;
  /** Opens the setup window, where a student adds or signs in to an AI. */
  openSetup(): Promise<void>;
};

export type Workspace = {
  ready: boolean;
  topics: TopicSummary[];
  topic: Topic | null;
  provider: ProviderId | null;
  /** Answers arriving right now, by message id, with their text so far. */
  live: ReadonlyMap<ItemId, string>;
  /** One plain sentence about what just happened, read out by screen readers. */
  notice: string;
  store: WorkspaceStore;
  createTopic(title: string): Promise<boolean>;
  openTopic(id: TopicId): Promise<void>;
  renameTopic(id: TopicId, title: string): Promise<boolean>;
  deleteTopic(id: TopicId): Promise<void>;
  /** Moves a topic to `to`, an index in `topics`. */
  moveTopic(id: TopicId, to: number): Promise<void>;
  addFiles(files: IncomingFile[]): Promise<void>;
  addText(text: string): Promise<boolean>;
  ask(question: string): Promise<boolean>;
  stop(answerId: ItemId): void;
  chooseProvider(id: ProviderId): Promise<void>;
  openSetup(): void;
};

export const SAVE_EVERY_MS = 500;

const tutorPrompt =
  "You are Screen Buddy, a friendly study helper for high school and college students. " +
  "The student's files for this topic are attached; use them when they help. " +
  "Answer in plain language. Keep it short, and use a short list when steps or parts help.";

const nameOf = (id: ProviderId) => copy[id].label;

/** What the student reads when an answer fails. Raw CLI wording stays out of it. */
export function explain(error: AiError, provider: ProviderId): string {
  const name = nameOf(provider);
  switch (error.kind) {
    case "not_installed":
      return `Screen Buddy can't find ${name} on this computer. Use "Set up an AI" at the bottom left to add it.`;
    case "not_signed_in":
      return `${name} needs you to sign in again. Use "Set up an AI" at the bottom left, then ask again.`;
    case "rate_limited": {
      const when = error.retryAt
        ? ` ${error.retryAt.slice(0, 200)}.`
        : " Try again a little later.";
      return `Your ${name} plan has reached its limit for now.${when}`;
    }
    case "unsupported_input":
      return `${name} can't read one of the files in this topic. Try a different AI.`;
    default:
      return "Something went wrong getting an answer. Check that you're online, then try again.";
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Yields from `source` until `signal` aborts, without waiting for the next event to arrive. */
async function* untilAborted<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]();
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal.aborted) resolve("aborted");
    signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
  try {
    for (;;) {
      const next = await Promise.race([iterator.next(), aborted]);
      if (next === "aborted" || next.done) return;
      yield next.value;
    }
  } finally {
    void iterator.return?.();
  }
}

type Run = { topicId: TopicId; abort: AbortController };
type Ending = Pick<AssistantMessage, "text" | "status" | "error">;

export function useWorkspaceController(deps: WorkspaceDeps): Workspace {
  const { store } = deps;
  const [ready, setReady] = useState(false);
  const [topics, setTopics] = useState<TopicSummary[]>([]);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [live, setLive] = useState<ReadonlyMap<ItemId, string>>(new Map());
  const [notice, setNotice] = useState("");
  /** The open topic, read after awaits, when `topic` may be out of date. */
  const openId = useRef<TopicId | null>(null);
  const runs = useRef(new Map<ItemId, Run>());

  const fail = (error: unknown) => {
    console.error(error);
    setNotice("Something went wrong saving that. Try again.");
  };
  /** Shows a topic the store just returned, if it is still the open one. */
  const show = (next: Topic) => {
    if (next.id === openId.current) setTopic(next);
  };
  const setLiveText = (id: ItemId, text: string | null) =>
    setLive((current) => {
      const next = new Map(current);
      if (text === null) next.delete(id);
      else next.set(id, text);
      return next;
    });

  async function refreshList() {
    const { topics } = await store.listTopics();
    setTopics(topics);
    return topics;
  }

  async function open(id: TopicId | null) {
    openId.current = id;
    if (!id) return setTopic(null);
    const liveIds = () => new Set(runs.current.keys());
    let found = await store.readTopic(id);
    if (found && settleInterrupted(found, liveIds()))
      found = await store.updateTopic(id, (t) => settleInterrupted(t, liveIds()) ?? t);
    if (openId.current !== id) return;
    setTopic(found);
    void store.updateSettings((s) => ({ ...s, openTopic: id })).catch(fail);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [{ topics, unreadable }, settings] = await Promise.all([
        store.listTopics(),
        store.readSettings(),
      ]);
      if (cancelled) return;
      setTopics(topics);
      if (unreadable.length)
        setNotice(
          `${plural(unreadable.length, "topic")} couldn't be opened because ${unreadable.length === 1 ? "its file is" : "their files are"} damaged.`,
        );
      await open((topics.find((t) => t.id === settings.openTopic) ?? topics[0])?.id ?? null);
      if (settings.provider) setProvider(settings.provider);
      else
        void deps
          .findProviders()
          .then((found) => !cancelled && setProvider((p) => p ?? found[0] ?? null))
          .catch(() => {});
      if (!cancelled) setReady(true);
    })().catch(fail);
    return () => {
      cancelled = true;
    };
    // Loads once per store; `open`, `fail` and `deps` are read at that moment on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  function checkTitle(title: string) {
    const name = title.trim();
    if (!name) setNotice("Give your topic a name first.");
    else if (name.length > 120) setNotice("Topic names can be up to 120 characters.");
    else return name;
    return null;
  }

  async function run(
    topicId: TopicId,
    answerId: ItemId,
    id: ProviderId,
    request: AskRequest,
    abort: AbortController,
  ) {
    let text = "";
    let ending: Ending | undefined;
    const save = (change: Partial<Ending>) =>
      store.updateTopic(topicId, (t) => updateAnswer(t, answerId, change)).then(show);
    // Saves the newest text at most every SAVE_EVERY_MS, and always within SAVE_EVERY_MS of it
    // arriving, so a reload during a long pause still finds it.
    let savedAt = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const saveSoon = () => {
      pending ??= setTimeout(
        () => {
          pending = undefined;
          savedAt = Date.now();
          void save({ text }).catch(() => {});
        },
        Math.max(0, savedAt + SAVE_EVERY_MS - Date.now()),
      );
    };
    try {
      const dirs = await deps.prepareDirs(id);
      for await (const event of untilAborted(
        ask(providers[id], request, deps.spawn, dirs, { signal: abort.signal }),
        abort.signal,
      )) {
        if (event.type === "text") {
          text = text ? `${text}\n\n${event.text}` : event.text;
          setLiveText(answerId, text);
          saveSoon();
        } else if (event.type === "done") ending = { text: event.answer, status: "complete" };
        // A failed run keeps no text: what arrived may be the CLI's own words ("Please run
        // /login"), and the student should see only the plain sentence.
        else ending = { text: "", status: "error", error: explain(event.error, id) };
      }
    } catch (error) {
      ending = {
        text: "",
        status: "error",
        error: explain({ kind: "failed", detail: String(error) }, id),
      };
    }
    if (abort.signal.aborted) ending = { text, status: "cancelled" };
    ending ??= {
      text: "",
      status: "error",
      error: explain({ kind: "failed", detail: "no answer" }, id),
    };
    clearTimeout(pending);
    runs.current.delete(answerId);
    // The topic may have been deleted while the answer arrived. Then there is nothing to save.
    await save(ending).catch(() => {});
    setLiveText(answerId, null);
    if (ending.status === "complete") setNotice("Your answer is ready.");
  }

  return {
    ready,
    topics,
    topic,
    provider,
    live,
    notice,
    store,

    async createTopic(title) {
      const name = checkTitle(title);
      if (!name) return false;
      try {
        const fresh = newTopic(name);
        await store.writeTopic(fresh);
        await refreshList();
        await open(fresh.id);
        setNotice(`Made a new topic called ${fresh.title}.`);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },

    openTopic: (id) => open(id).catch(fail),

    async renameTopic(id, title) {
      const name = checkTitle(title);
      if (!name) return false;
      try {
        show(await store.updateTopic(id, (t) => ({ ...t, title: name })));
        await refreshList();
        setNotice(`Renamed the topic to ${name}.`);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },

    async deleteTopic(id) {
      const index = topics.findIndex((t) => t.id === id);
      const title = topics[index]?.title ?? "the topic";
      try {
        for (const r of runs.current.values()) if (r.topicId === id) r.abort.abort();
        await store.deleteTopic(id);
        await store.updateSettings((s) => ({
          ...s,
          topicOrder: s.topicOrder.filter((t) => t !== id),
          openTopic: s.openTopic === id ? undefined : s.openTopic,
        }));
        const left = await refreshList();
        if (openId.current === id) await open((left[index] ?? left[index - 1])?.id ?? null);
        setNotice(`Deleted ${title}.`);
      } catch (error) {
        fail(error);
      }
    },

    async moveTopic(id, to) {
      const from = topics.findIndex((t) => t.id === id);
      if (from < 0 || to < 0 || to >= topics.length || from === to) return;
      const next = [...topics];
      next.splice(to, 0, ...next.splice(from, 1));
      setTopics(next);
      try {
        await store.updateSettings((s) => ({ ...s, topicOrder: next.map((t) => t.id) }));
        setNotice(`Moved ${next[to]!.title} to number ${to + 1} of ${next.length}.`);
      } catch (error) {
        fail(error);
      }
    },

    async addFiles(files) {
      const id = openId.current;
      if (!id) return setNotice("Make a topic first, then add your files.");
      if (!files.length) return;
      let added = 0;
      const problems: string[] = [];
      for (const file of files) {
        try {
          const result = await ingestFile(store, id, file);
          if (result.ok) {
            added += 1;
            show(result.topic);
          } else problems.push(result.problem);
        } catch (error) {
          console.error(error);
          problems.push(`Something went wrong saving "${file.name}". Try again.`);
        }
      }
      if (added) await refreshList().catch(fail);
      setNotice([added ? `Added ${plural(added, "file")}.` : "", ...problems].join(" ").trim());
    },

    async addText(text) {
      const id = openId.current;
      if (!id) {
        setNotice("Make a topic first, then add your text.");
        return false;
      }
      try {
        const result = await ingestText(store, id, text);
        if (!result.ok) {
          setNotice(result.problem);
          return false;
        }
        show(result.topic);
        await refreshList();
        setNotice(`Added the text "${result.source.title}".`);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },

    async ask(question) {
      const current = topic;
      if (!current || !question.trim()) return false;
      if (!provider) {
        setNotice(
          'Pick which AI answers your questions first. It is under "AI that answers" at the bottom left.',
        );
        return false;
      }
      if (question.trim().length > 8000) {
        setNotice("That question is too long. Questions can be up to 8,000 characters.");
        return false;
      }
      try {
        const prepared = await prepareAttachments(current, store, providers[provider]);
        let answerId!: ItemId;
        show(
          await store.updateTopic(current.id, (t) => {
            const started = startExchange(t, { question, provider, attachments: prepared.sent });
            answerId = started.answerId;
            return started.topic;
          }),
        );
        const abort = new AbortController();
        runs.current.set(answerId, { topicId: current.id, abort });
        setLiveText(answerId, "");
        const left = prepared.unreadable.map((s) => `"${s.title}"`).join(", ");
        setNotice(
          left
            ? `${nameOf(provider)} can't read PDFs yet, so it won't see ${left}.`
            : "Getting your answer…",
        );
        void run(
          current.id,
          answerId,
          provider,
          { system: tutorPrompt, prompt: question.trim(), attachments: prepared.attachments },
          abort,
        );
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },

    stop(answerId) {
      runs.current.get(answerId)?.abort.abort();
      setNotice("Stopped. What came in so far is saved.");
    },

    async chooseProvider(id) {
      setProvider(id);
      try {
        await store.updateSettings((s) => ({ ...s, provider: id }));
        setNotice(`${nameOf(id)} will answer your questions.`);
      } catch (error) {
        fail(error);
      }
    },

    openSetup() {
      void deps.openSetup().catch(fail);
    },
  };
}

const Ctx = createContext<Workspace | null>(null);
export const WorkspaceContext = Ctx.Provider;

export function useWorkspace() {
  const workspace = useContext(Ctx);
  if (!workspace) throw new Error("useWorkspace needs a WorkspaceContext");
  return workspace;
}
