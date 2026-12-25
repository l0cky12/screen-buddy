import { useState } from "react";
import {
  addCards,
  artifactsOf,
  chatAttachment,
  daysUntilDue,
  dueCards,
  editCard,
  flashcardRequest,
  makeFlashcards,
  moveCard,
  removeArtifact,
  removeCard,
  reviewCard,
  sourceAttachment,
  BOX_DAYS,
  type Box,
  type Deck,
  type Grade,
} from "@screen-buddy/study";
import type { Flashcard, ItemId } from "@screen-buddy/workspace";
import { ConfirmDelete } from "./ConfirmDelete";
import type { StudyProps } from "./types";

const boxNames = BOX_DAYS.map((days, box) =>
  box === 0
    ? "Box 1: new and missed cards, every day"
    : `Box ${box + 1}: every ${days === 1 ? "day" : days === 7 ? "week" : days === 14 ? "2 weeks" : `${days} days`}`,
);

function dueText(card: Flashcard, now: Date) {
  const days = daysUntilDue(card, now);
  return days <= 0 ? "Review today" : days === 1 ? "Review tomorrow" : `Review in ${days} days`;
}

type Session = { queue: ItemId[]; index: number; gotIt: number };

/** One review pass over the cards that were due when it started. */
function Review({
  deck,
  session,
  onGrade,
  onDone,
}: {
  deck: Deck;
  session: Session;
  onGrade: (card: Flashcard, grade: Grade) => void;
  onDone: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const card = deck.cards.find((c) => c.id === session.queue[session.index]);
  if (!card)
    return (
      <section className="study-review" aria-labelledby="review-heading">
        <h3 id="review-heading">Review finished</h3>
        <p role="status">
          You got {session.gotIt} of {session.queue.length} right. Cards you missed are back in box
          1.
        </p>
        <button type="button" className="sb-primary" onClick={onDone}>
          Back to the cards
        </button>
      </section>
    );
  return (
    <section className="study-review" aria-labelledby="review-heading">
      <h3 id="review-heading">
        Card {session.index + 1} of {session.queue.length}
      </h3>
      <p className="study-card-face">{card.front}</p>
      {revealed ? (
        <>
          <p className="study-card-face study-card-back" aria-live="polite">
            {card.back}
          </p>
          <div className="study-actions">
            <button
              type="button"
              className="sb-primary"
              onClick={() => {
                setRevealed(false);
                onGrade(card, "got_it");
              }}
            >
              I got it
            </button>
            <button
              type="button"
              className="sb-secondary"
              onClick={() => {
                setRevealed(false);
                onGrade(card, "not_yet");
              }}
            >
              Not yet
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="sb-primary" onClick={() => setRevealed(true)}>
          Show answer
        </button>
      )}
      <button type="button" className="study-link" onClick={onDone}>
        Stop reviewing
      </button>
    </section>
  );
}

function CardRow({
  card,
  deck,
  update,
}: {
  card: Flashcard;
  deck: Deck;
  update: StudyProps["update"];
}) {
  const [editing, setEditing] = useState<{ front: string; back: string } | null>(null);
  const now = new Date();
  if (editing)
    return (
      <li className="study-card-row">
        <form
          className="study-card-form"
          onSubmit={(e) => {
            e.preventDefault();
            void update((t) => editCard(t, deck.id, card.id, editing, new Date())).then(
              (ok) => ok && setEditing(null),
            );
          }}
        >
          <label>
            Question
            <textarea
              value={editing.front}
              onChange={(e) => setEditing({ ...editing, front: e.target.value })}
            />
          </label>
          <label>
            Answer
            <textarea
              value={editing.back}
              onChange={(e) => setEditing({ ...editing, back: e.target.value })}
            />
          </label>
          <div className="study-actions">
            <button
              type="submit"
              className="sb-primary"
              disabled={!editing.front.trim() || !editing.back.trim()}
            >
              Save card
            </button>
            <button type="button" className="sb-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      </li>
    );
  return (
    <li className="study-card-row">
      <div>
        <p className="study-card-front">{card.front}</p>
        <p className="study-muted">{card.back}</p>
        <p className="study-muted">{dueText(card, now)}</p>
      </div>
      <div className="study-card-tools">
        <label>
          <span className="study-sr">Move “{card.front}” to</span>
          <select
            value={card.box}
            onChange={(e) =>
              void update((t) =>
                moveCard(t, deck.id, card.id, Number(e.target.value) as Box, new Date()),
              )
            }
          >
            {BOX_DAYS.map((_, box) => (
              <option key={box} value={box}>
                Box {box + 1}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="study-link"
          onClick={() => setEditing({ front: card.front, back: card.back })}
        >
          Edit
        </button>
        <button
          type="button"
          className="study-link"
          onClick={() => void update((t) => removeCard(t, deck.id, card.id, new Date()))}
        >
          Delete
        </button>
      </div>
    </li>
  );
}

/** Make cards by hand, or from a file or a chat with the student's AI. */
function AddCards({ topic, store, update, ask, deck }: StudyProps & { deck: Deck }) {
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const from = [
    ...topic.sources.map((s) => ({ value: `source:${s.id}`, label: s.title })),
    ...artifactsOf(topic, "chat").map((c) => ({
      value: `chat:${c.id}`,
      label: `Chat: ${c.title}`,
    })),
  ];
  const [choice, setChoice] = useState(from[0]?.value ?? "");
  const [count, setCount] = useState(5);
  const [state, setState] = useState<{ busy: boolean; message: string }>({
    busy: false,
    message: "",
  });

  async function generate() {
    const [kind, id] = choice.split(":");
    const source = topic.sources.find((s) => s.id === id);
    const chat = artifactsOf(topic, "chat").find((c) => c.id === id);
    if (!(kind === "source" ? source : chat)) return;
    setState({ busy: true, message: "Making cards. This can take up to a minute." });
    let attachment;
    try {
      attachment = source
        ? sourceAttachment(
            source,
            "file" in source ? await store.readFile(topic.id, source.file) : undefined,
          )
        : chatAttachment(chat!);
    } catch {
      return setState({
        busy: false,
        message: "That file couldn't be opened. Try adding it again.",
      });
    }
    const what = source
      ? `this file, “${source.title}”`
      : "this chat between a student and a tutor";
    const result = await makeFlashcards(ask, flashcardRequest(what, count, [attachment]), count);
    if (!result.ok) return setState({ busy: false, message: result.message });
    const saved = await update((t) =>
      addCards(t, deck.id, result.cards, new Date(), source ? [source.id] : []),
    );
    setState({
      busy: false,
      message: saved
        ? `Added ${result.cards.length} cards.`
        : "The cards couldn't be saved. Try again.",
    });
  }

  return (
    <div className="study-add">
      <form
        className="study-card-form"
        aria-labelledby="add-card-heading"
        onSubmit={(e) => {
          e.preventDefault();
          void update((t) =>
            addCards(t, deck.id, [{ front: front.trim(), back: back.trim() }], new Date()),
          ).then((ok) => {
            if (!ok) return;
            setFront("");
            setBack("");
          });
        }}
      >
        <h3 id="add-card-heading">Write a card</h3>
        <label>
          Question
          <textarea value={front} onChange={(e) => setFront(e.target.value)} maxLength={2000} />
        </label>
        <label>
          Answer
          <textarea value={back} onChange={(e) => setBack(e.target.value)} maxLength={4000} />
        </label>
        <button type="submit" className="sb-secondary" disabled={!front.trim() || !back.trim()}>
          Add card
        </button>
      </form>
      <form
        className="study-card-form"
        aria-labelledby="ai-cards-heading"
        onSubmit={(e) => {
          e.preventDefault();
          void generate();
        }}
      >
        <h3 id="ai-cards-heading">Let your AI make cards</h3>
        {from.length ? (
          <>
            <label>
              From
              <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                {from.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              How many
              <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[3, 5, 10].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <button type="submit" className="sb-secondary" disabled={state.busy}>
              Make cards
            </button>
          </>
        ) : (
          <p className="study-muted">Add a file or start a chat first.</p>
        )}
        <p role="status" className="study-muted">
          {state.message}
        </p>
      </form>
    </div>
  );
}

/** A flashcard deck: review what is due, see every box, and add or move cards. */
export function FlashcardsView(props: StudyProps & { artifact: Deck }) {
  const { artifact: deck, update } = props;
  const [session, setSession] = useState<Session | null>(null);
  const now = new Date();
  const due = dueCards(deck.cards, now);

  if (session)
    return (
      <article className="study-view" aria-labelledby="deck-heading">
        <h2 id="deck-heading">{deck.title}</h2>
        <Review
          deck={deck}
          session={session}
          onGrade={(card, grade) => {
            void update((t) => reviewCard(t, deck.id, card.id, grade, new Date()));
            setSession({
              ...session,
              index: session.index + 1,
              gotIt: session.gotIt + (grade === "got_it" ? 1 : 0),
            });
          }}
          onDone={() => setSession(null)}
        />
      </article>
    );

  return (
    <article className="study-view" aria-labelledby="deck-heading">
      <div className="study-toolbar">
        <h2 id="deck-heading">{deck.title}</h2>
        <button
          type="button"
          className="sb-primary"
          disabled={!due.length}
          onClick={() => setSession({ queue: due.map((c) => c.id), index: 0, gotIt: 0 })}
        >
          {due.length
            ? `Review ${due.length} ${due.length === 1 ? "card" : "cards"}`
            : "Nothing to review today"}
        </button>
      </div>
      {BOX_DAYS.map((_, box) => {
        const cards = deck.cards.filter((c) => c.box === box);
        if (!cards.length) return null;
        return (
          <section key={box} aria-labelledby={`box-${box}`}>
            <h3 id={`box-${box}`}>
              {boxNames[box]} ({cards.length})
            </h3>
            <ul className="study-cards">
              {cards.map((card) => (
                <CardRow key={card.id} card={card} deck={deck} update={update} />
              ))}
            </ul>
          </section>
        );
      })}
      {!deck.cards.length && (
        <p className="study-muted">No cards yet. Write one or let your AI make some.</p>
      )}
      <AddCards {...props} deck={deck} />
      <ConfirmDelete
        label="Delete this deck"
        question={`Delete all ${deck.cards.length} cards in this deck for good?`}
        onDelete={() => void update((t) => removeArtifact(t, deck.id))}
      />
    </article>
  );
}
