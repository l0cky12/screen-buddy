import { enableShortcut } from "./native";

/** Shows the capture shortcut, or a way to get it back from the app that took it. */
export function ShortcutHint({ available }: { available: boolean }) {
  if (available)
    return (
      <span className="shortcut-hint">
        <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> captures your screen
      </span>
    );
  return (
    <span className="shortcut-hint" role="status">
      Another app is using Ctrl+Shift+Space. Use the Capture button, or close that app and{" "}
      <button type="button" className="text-link" onClick={() => void enableShortcut()}>
        try again
      </button>
      .
    </span>
  );
}
