/**
 * The Leitner review schedule. A card starts in box 0. "Got it" moves it up one box, "Not yet"
 * sends it back to box 0, and each box waits longer before the card comes back. Days are local
 * calendar days, so a card reviewed at 9 pm is due again the next morning, not the next 9 pm.
 */
import { FLASHCARD_BOXES, type Flashcard } from "@screen-buddy/workspace";

/** Days a card waits in each box before it is due again. Index = box. */
export const BOX_DAYS = [0, 1, 3, 7, 14] as const satisfies { length: typeof FLASHCARD_BOXES };

export type Box = 0 | 1 | 2 | 3 | 4;
export type Grade = "got_it" | "not_yet";

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(date: Date) {
  // Date.UTC on the local calendar date counts days without daylight-saving drift.
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** Days from `now` until the card is due: 0 or less means due today. New cards are due at once. */
export function daysUntilDue(card: Flashcard, now: Date): number {
  if (!card.lastReviewedAt) return 0;
  const due = dayNumber(new Date(card.lastReviewedAt)) + BOX_DAYS[card.box as Box];
  return due - dayNumber(now);
}

export const isDue = (card: Flashcard, now: Date) => daysUntilDue(card, now) <= 0;

/** Due cards, lowest box first (the ones the student knows least), then the longest overdue. */
export function dueCards(cards: Flashcard[], now: Date): Flashcard[] {
  return cards
    .filter((card) => isDue(card, now))
    .sort((a, b) => a.box - b.box || daysUntilDue(a, now) - daysUntilDue(b, now));
}

export function review(card: Flashcard, grade: Grade, now: Date): Flashcard {
  const box = grade === "got_it" ? Math.min(card.box + 1, FLASHCARD_BOXES - 1) : 0;
  return { ...card, box, lastReviewedAt: now.toISOString() };
}

/** A manual move counts as a review today, so a card moved up does not come straight back. */
export function moveToBox(card: Flashcard, box: Box, now: Date): Flashcard {
  return { ...card, box, lastReviewedAt: now.toISOString() };
}
