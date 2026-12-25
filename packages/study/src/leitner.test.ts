import { describe, expect, it } from "vitest";
import { flashcardSchema, type Flashcard } from "@screen-buddy/workspace";
import { BOX_DAYS, daysUntilDue, dueCards, isDue, moveToBox, review } from "./leitner.ts";
import { newItemId } from "./artifacts.ts";

// Local times, because the schedule counts the student's calendar days.
const at = (day: number, hour = 9) => new Date(2027, 0, day, hour);

function card(box: number, reviewed?: Date, front = "Q"): Flashcard {
  return flashcardSchema.parse({
    id: newItemId(),
    front,
    back: "A",
    box,
    createdAt: at(1).toISOString(),
    ...(reviewed ? { lastReviewedAt: reviewed.toISOString() } : {}),
  });
}

describe("Leitner review schedule", () => {
  it("makes a new card due at once", () => {
    expect(isDue(card(0), at(1))).toBe(true);
  });

  it("waits 0, 1, 3, 7 and 14 days in boxes 0 to 4", () => {
    expect(BOX_DAYS).toEqual([0, 1, 3, 7, 14]);
    BOX_DAYS.forEach((days, box) => {
      const c = card(box, at(10));
      expect(daysUntilDue(c, at(10)), `box ${box}`).toBe(days);
      expect(isDue(c, at(10 + days)), `box ${box} on its day`).toBe(true);
      if (days > 0) expect(isDue(c, at(10 + days - 1)), `box ${box} a day early`).toBe(false);
    });
  });

  it("counts calendar days, so a card reviewed late at night is due the next morning", () => {
    const c = card(1, at(10, 23));
    expect(isDue(c, at(11, 7))).toBe(true);
    expect(isDue(c, at(10, 23))).toBe(false);
  });

  it("moves a card up one box when the student got it, and stops at box 4", () => {
    let c = card(0);
    const boxes = [];
    for (let i = 0; i < 6; i++) {
      c = review(c, "got_it", at(2 + i));
      boxes.push(c.box);
    }
    expect(boxes).toEqual([1, 2, 3, 4, 4, 4]);
    expect(c.lastReviewedAt).toBe(at(7).toISOString());
    expect(flashcardSchema.safeParse(c).success).toBe(true);
  });

  it("sends a missed card back to box 0, due again today", () => {
    const missed = review(card(3, at(1)), "not_yet", at(8));
    expect(missed.box).toBe(0);
    expect(isDue(missed, at(8))).toBe(true);
  });

  it("lists due cards weakest box first, then longest overdue, and leaves the rest out", () => {
    const cards = [
      card(2, at(1), "box 2, due day 4"),
      card(0, undefined, "new"),
      card(1, at(3), "box 1, due day 4"),
      card(1, at(1), "box 1, due day 2"),
      card(4, at(9), "box 4, not due"),
    ];
    expect(dueCards(cards, at(10)).map((c) => c.front)).toEqual([
      "new",
      "box 1, due day 2",
      "box 1, due day 4",
      "box 2, due day 4",
    ]);
  });

  it("treats a manual move as a review today", () => {
    const moved = moveToBox(card(0), 3, at(5));
    expect(moved.box).toBe(3);
    expect(daysUntilDue(moved, at(5))).toBe(7);
  });
});
