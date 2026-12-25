/** Which of a topic's sources go with a question, and in what form. */
import type { AiProvider, Attachment } from "@screen-buddy/ai";
import type { Source, SourceId, Topic } from "@screen-buddy/workspace";
import type { WorkspaceStore } from "@screen-buddy/workspace/store";

/** The contract allows 20 attachments per question. The newest sources win. */
export const MAX_ATTACHMENTS = 20;

export type Prepared = {
  attachments: Attachment[];
  /** The sources that were sent, for the question's `attachments`. */
  sent: SourceId[];
  /** Sources this AI cannot read, so they were left out. */
  unreadable: Source[];
};

/** Every source in the topic, up to the limit, as attachments this provider can read. */
export async function prepareAttachments(
  topic: Topic,
  store: WorkspaceStore,
  provider: AiProvider,
): Promise<Prepared> {
  const out: Prepared = { attachments: [], sent: [], unreadable: [] };
  for (const source of topic.sources.slice(-MAX_ATTACHMENTS)) {
    if (source.kind === "note" || source.kind === "text") {
      const text = source.kind === "note" ? source.markdown : source.text;
      out.attachments.push({ kind: "text", name: source.title, text });
    } else if (provider.capabilities[source.kind] === "none") {
      out.unreadable.push(source);
      continue;
    } else {
      const bytes = await store.readFile(topic.id, source.file);
      out.attachments.push(
        source.kind === "pdf"
          ? { kind: "pdf", name: source.title, bytes }
          : { kind: "image", name: source.title, mediaType: source.file.mediaType, bytes },
      );
    }
    out.sent.push(source.id);
  }
  return out;
}
