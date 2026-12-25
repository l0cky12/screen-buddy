import { useState } from "react";

/** A delete button that asks once more, since deleting a note or a deck cannot be undone. */
export function ConfirmDelete({
  label,
  question,
  onDelete,
}: {
  label: string;
  question: string;
  onDelete: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="study-actions">
      {asking ? (
        <>
          <span>{question}</span>
          <button type="button" className="sb-secondary study-danger" onClick={onDelete}>
            Yes, delete it
          </button>
          <button type="button" className="sb-secondary" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button type="button" className="sb-secondary" onClick={() => setAsking(true)}>
          {label}
        </button>
      )}
    </div>
  );
}
