import { useState } from "react";
import type { Mode, Provider } from "@screen-buddy/annotations";
import { KeyField, keyIssue, providerNames, Settings } from "@screen-buddy/ui";
import * as native from "./native";

interface DesktopSettingsProps {
  desktop: native.Desktop;
  /** Stops a question that was started with the previous settings. */
  interrupt: () => void;
  close: () => void;
}

function KeyForm({
  provider,
  desktop,
  interrupt,
  close,
}: DesktopSettingsProps & { provider: Provider }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const name = providerNames[provider];
  const saved = desktop.savedKeys.includes(provider);

  async function run(change: () => Promise<void>) {
    setError("");
    setNotice("");
    try {
      await change();
      return true;
    } catch (issue) {
      setError((issue as Error).message);
      return false;
    }
  }

  async function submit() {
    const apiKey = key.trim();
    const issue = apiKey ? keyIssue(apiKey) : saved ? "" : `Enter a key to use ${name}.`;
    if (issue) return setError(issue);
    interrupt();
    if (await run(() => native.useProvider(provider, apiKey || undefined))) close();
  }

  async function forget() {
    const active = desktop.provider === provider;
    if (active) interrupt();
    if (await run(() => native.forgetKey(provider)))
      setNotice(active ? "Key removed. Buddy is back in demo mode." : "Saved key removed.");
  }

  return (
    <form
      className="sb-fields"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p>
        When you ask, the app sends a screenshot and your question straight to {name}. Provider
        charges may apply.
      </p>
      <KeyField
        provider={provider}
        value={key}
        change={(value) => {
          setKey(value);
          setError("");
          setNotice("");
        }}
        placeholder={saved ? "Saved. Paste a new key to replace it" : "Paste your key"}
      />
      <p>
        {desktop.keysPersist
          ? "Your key is stored in Windows Credential Manager for your account on this PC."
          : "Your key stays in memory until you quit."}
      </p>
      {saved && (
        <button type="button" className="sb-forget" onClick={forget}>
          Forget saved key
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="sb-field-error">
          {error}
        </p>
      )}
      <button className="sb-primary">Use {name}</button>
    </form>
  );
}

export function DesktopSettings(props: DesktopSettingsProps) {
  const { desktop, interrupt, close } = props;
  const [error, setError] = useState("");
  return (
    <Settings
      provider={desktop.provider}
      about="Lessons, marks and 3D models work without a key or a connection, and your images stay on this PC. To have a screenshot read and explained, choose a provider."
      useDemo={() => {
        interrupt();
        native.useProvider("demo").then(close, (issue: Error) => setError(issue.message));
      }}
      fields={(provider) => <KeyForm key={provider} provider={provider} {...props} />}
      close={close}
    >
      {error && (
        <p role="alert" className="sb-field-error">
          {error}
        </p>
      )}
    </Settings>
  );
}

export const modeName = (mode: Mode) => (mode === "demo" ? "Demo mode" : providerNames[mode]);
