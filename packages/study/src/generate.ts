/**
 * Making flashcards with the student's AI. The views never see a provider or a `Spawn`: they get
 * an `AskFn`, which the host builds from `ask()` in @screen-buddy/ai.
 */
import type {
  AiErrorKind,
  AiEvent,
  AskRequest,
  Attachment,
  ImageMediaType,
} from "@screen-buddy/ai";
import type { ArtifactOf } from "./artifacts.ts";
import type { CardText } from "./decks.ts";
import type { Source } from "@screen-buddy/workspace";
import { z } from "zod";

export type AskFn = (request: AskRequest) => AsyncIterable<AiEvent>;

export const MAX_GENERATED_CARDS = 20;

/** What the student reads when an AI request fails. Never raw CLI output. */
export type Failure = AiErrorKind | "no_cards";

export const failureMessages: Record<Failure, string> = {
  not_installed: "Your AI app isn't installed or didn't start. Open setup to fix it.",
  not_signed_in: "You're signed out of your AI. Sign in again from setup.",
  rate_limited: "You've reached your AI plan's limit for now. Try again later.",
  unsupported_input:
    "Your AI can't read this kind of file. Mark the part you want on the page and make cards from that mark.",
  timed_out: "Your AI took too long, so it was stopped. Try again.",
  cancelled: "This was stopped before it finished.",
  failed: "Something went wrong while asking your AI. Try again.",
  no_cards: "Your AI answered, but its answer had no flashcards in it. Try again.",
};

export type AskResult =
  { ok: true; answer: string } | { ok: false; failure: Failure; message: string; retryAt?: string };

const failed = (failure: Failure, retryAt?: string): Extract<AskResult, { ok: false }> => ({
  ok: false,
  failure,
  message: failureMessages[failure],
  ...(retryAt ? { retryAt } : {}),
});

/** Runs one request to the end. `onText` sees the answer as it streams. */
export async function askOnce(
  ask: AskFn,
  request: AskRequest,
  onText?: (soFar: string) => void,
): Promise<AskResult> {
  let soFar = "";
  for await (const event of ask(request)) {
    if (event.type === "text") onText?.((soFar += event.text));
    else if (event.type === "done") return { ok: true, answer: event.answer };
    else return failed(event.error.kind, event.error.retryAt);
  }
  return failed("failed");
}

const FLASHCARD_SYSTEM = `You make study flashcards for a high school or college student.
Use only what the material shows. Each card tests one idea.
Keep each front under 200 characters and each back under 400 characters.
Reply with JSON only, no other text, in exactly this shape:
{"cards":[{"front":"a question","back":"its answer"}]}`;

export function flashcardRequest(
  what: string,
  count: number,
  attachments: Attachment[],
  note?: string,
): AskRequest {
  const n = Math.max(1, Math.min(MAX_GENERATED_CARDS, Math.round(count)));
  return {
    system: FLASHCARD_SYSTEM,
    prompt: [
      `Make exactly ${n} flashcards from ${what}.`,
      note && `The student's note about it: ${note}`,
    ]
      .filter(Boolean)
      .join("\n"),
    attachments,
  };
}

const text = z.string().trim().min(1);
const cardSchema = z.union([
  z.object({ front: text, back: text }),
  z
    .object({ question: text, answer: text })
    .transform((c) => ({ front: c.question, back: c.answer })),
]);

function clip(card: CardText): CardText {
  return { front: card.front.slice(0, 2000), back: card.back.slice(0, 4000) };
}

function fromJson(answer: string): CardText[] {
  const candidates = [
    ...[...answer.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]!),
    answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1),
    answer.slice(answer.indexOf("["), answer.lastIndexOf("]") + 1),
  ];
  for (const candidate of candidates) {
    let json: unknown;
    try {
      json = JSON.parse(candidate);
    } catch {
      continue;
    }
    const list = Array.isArray(json) ? json : (json as { cards?: unknown })?.cards;
    if (!Array.isArray(list)) continue;
    const cards = list.flatMap((item) => {
      const parsed = cardSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
    if (cards.length) return cards;
  }
  return [];
}

/** "Q: … / A: …" or "Front: … / Back: …" pairs, for a model that ignored the JSON shape. */
function fromLines(answer: string): CardText[] {
  const cards: CardText[] = [];
  let front: string | null = null;
  for (const line of answer.split("\n")) {
    const q = /^\s*(?:\d+[.)]\s*)?\**\s*(?:Q|Question|Front)\s*[:.]\s*\**\s*(.+)$/i.exec(line);
    const a = /^\s*\**\s*(?:A|Answer|Back)\s*[:.]\s*\**\s*(.+)$/i.exec(line);
    if (q) front = q[1]!.trim();
    else if (a && front) {
      cards.push({ front, back: a[1]!.trim() });
      front = null;
    }
  }
  return cards;
}

/** Reads flashcards out of a model's answer. Returns [] when it has none. */
export function parseFlashcards(answer: string, max = MAX_GENERATED_CARDS): CardText[] {
  const cards = fromJson(answer);
  return (cards.length ? cards : fromLines(answer)).slice(0, max).map(clip);
}

export type CardsResult = { ok: true; cards: CardText[] } | Extract<AskResult, { ok: false }>;

export async function makeFlashcards(
  ask: AskFn,
  request: AskRequest,
  max = MAX_GENERATED_CARDS,
): Promise<CardsResult> {
  const result = await askOnce(ask, request);
  if (!result.ok) return result;
  const cards = parseFlashcards(result.answer, max);
  return cards.length ? { ok: true, cards } : failed("no_cards");
}

/** A plain file name for the CLI's working folder. */
function fileName(source: Source, extension: string) {
  const stem = source.title
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${stem.slice(0, 40) || "source"}.${extension}`;
}

/** How a whole source reaches the AI. `bytes` are the stored file for PDFs and images. */
export function sourceAttachment(source: Source, bytes?: Uint8Array): Attachment {
  switch (source.kind) {
    case "pdf":
      return { kind: "pdf", name: fileName(source, "pdf"), bytes: bytes ?? new Uint8Array() };
    case "image": {
      // The schema limits an image source to image types; its inferred type does not say so.
      const mediaType = source.file.mediaType as ImageMediaType;
      const extension = mediaType === "image/jpeg" ? "jpg" : mediaType.slice(6);
      return {
        kind: "image",
        name: fileName(source, extension),
        mediaType,
        bytes: bytes ?? new Uint8Array(),
      };
    }
    case "note":
      return { kind: "text", name: fileName(source, "md"), text: source.markdown };
    case "text":
      return { kind: "text", name: fileName(source, "txt"), text: source.text };
  }
}

/** A chat as plain text, so cards can be made from what the student and the AI said. */
export function chatAttachment(chat: ArtifactOf<"chat">): Attachment {
  const lines = chat.messages
    .filter((m) => m.role === "user" || m.status === "complete")
    .map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.text}`);
  return { kind: "text", name: "chat.txt", text: lines.join("\n\n") };
}
