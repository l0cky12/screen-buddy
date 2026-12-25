/** Flashcard decks (`flashcards` artifacts) and the cards inside them. */
import type {
  ArtifactId,
  Flashcard,
  ItemId,
  Source,
  SourceId,
  Topic,
} from "@screen-buddy/workspace";
import {
  addArtifact,
  artifactsOf,
  changeArtifact,
  newArtifactId,
  newItemId,
  type ArtifactOf,
} from "./artifacts.ts";
import { moveToBox, review, type Box, type Grade } from "./leitner.ts";

export type Deck = ArtifactOf<"flashcards">;
export type CardText = { front: string; back: string };

export function addDeck(
  topic: Topic,
  deck: { id: ArtifactId; title: string; sourceIds?: SourceId[]; cards?: CardText[] },
  now: Date,
): Topic {
  const at = now.toISOString();
  return addArtifact(topic, {
    kind: "flashcards",
    id: deck.id,
    title: deck.title,
    sourceIds: deck.sourceIds ?? [],
    cards: (deck.cards ?? []).map((card) => newCard(card, now)),
    createdAt: at,
    updatedAt: at,
  });
}

function newCard({ front, back }: CardText, now: Date): Flashcard {
  return { id: newItemId(), front, back, box: 0, createdAt: now.toISOString() };
}

/** The deck made from exactly this one source, where cards from that source go by default. */
export function deckForSource(topic: Topic, sourceId: SourceId): Deck | undefined {
  return artifactsOf(topic, "flashcards").find(
    (deck) => deck.sourceIds.length === 1 && deck.sourceIds[0] === sourceId,
  );
}

export function addCards(
  topic: Topic,
  deckId: ArtifactId,
  cards: CardText[],
  now: Date,
  sourceIds: SourceId[] = [],
): Topic {
  return changeArtifact(topic, "flashcards", deckId, now, (deck) => ({
    ...deck,
    sourceIds: [...new Set([...deck.sourceIds, ...sourceIds])],
    cards: [...deck.cards, ...cards.map((card) => newCard(card, now))],
  }));
}

function changeCard(
  topic: Topic,
  deckId: ArtifactId,
  cardId: ItemId,
  now: Date,
  change: (card: Flashcard) => Flashcard | null,
): Topic {
  return changeArtifact(topic, "flashcards", deckId, now, (deck) => ({
    ...deck,
    cards: deck.cards.flatMap((card) => {
      if (card.id !== cardId) return [card];
      const next = change(card);
      return next ? [{ ...next, id: cardId }] : [];
    }),
  }));
}

export const editCard = (
  topic: Topic,
  deckId: ArtifactId,
  cardId: ItemId,
  text: CardText,
  now: Date,
) => changeCard(topic, deckId, cardId, now, (card) => ({ ...card, ...text }));

export const removeCard = (topic: Topic, deckId: ArtifactId, cardId: ItemId, now: Date) =>
  changeCard(topic, deckId, cardId, now, () => null);

export const reviewCard = (
  topic: Topic,
  deckId: ArtifactId,
  cardId: ItemId,
  grade: Grade,
  now: Date,
) => changeCard(topic, deckId, cardId, now, (card) => review(card, grade, now));

export const moveCard = (topic: Topic, deckId: ArtifactId, cardId: ItemId, box: Box, now: Date) =>
  changeCard(topic, deckId, cardId, now, (card) => moveToBox(card, box, now));

/** Adds cards to the source's own deck, making "Flashcards: <title>" first when it has none. */
export function addCardsFromSource(
  topic: Topic,
  source: Pick<Source, "id" | "title">,
  cards: CardText[],
  now: Date,
): Topic {
  const deck = deckForSource(topic, source.id);
  if (deck) return addCards(topic, deck.id, cards, now);
  const title = `Flashcards: ${source.title}`.slice(0, 120);
  return addDeck(topic, { id: newArtifactId(), title, sourceIds: [source.id], cards }, now);
}
