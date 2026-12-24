"use client";

import { useState, type ReactNode } from "react";
import { API_KEY_PATTERN, providers, type Mode, type Provider } from "@screen-buddy/annotations";
import { Dialog } from "./Dialog";

export const providerNames = { demo: "Demo", openai: "OpenAI", anthropic: "Anthropic" };

export function keyIssue(apiKey: string) {
  return API_KEY_PATTERN.test(apiKey) ? "" : "Check your API key for missing characters or spaces.";
}

export function KeyField({
  provider,
  value,
  change,
  optional = false,
  placeholder,
}: {
  provider: Provider;
  value: string;
  change: (value: string) => void;
  optional?: boolean;
  placeholder: string;
}) {
  return (
    <label className="sb-key-label">
      {providerNames[provider]} API key {optional ? "(optional)" : ""}
      <input
        type="password"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => change(event.target.value)}
        placeholder={placeholder}
        maxLength={512}
      />
    </label>
  );
}

interface SettingsProps {
  provider: Mode;
  /** What demo mode can do in this app. */
  about: string;
  useDemo: () => void;
  /** The key form. Each host stores keys in its own way. */
  fields: (provider: Provider) => ReactNode;
  close: () => void;
  children?: ReactNode;
}

export function Settings({ provider, about, useDemo, fields, close, children }: SettingsProps) {
  const [mode, setMode] = useState<Mode>(provider);
  return (
    <Dialog title="Buddy settings" close={close}>
      <div className="sb-settings">
        <div role="group" aria-label="Choose a provider" className="sb-options">
          {(["demo", ...providers] as const).map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setMode(name)}
              aria-pressed={mode === name}
            >
              {providerNames[name]}
            </button>
          ))}
        </div>
        {mode === "demo" ? (
          <div className="sb-fields">
            <p>{about}</p>
            <button type="button" className="sb-primary" onClick={useDemo}>
              Use demo mode
            </button>
          </div>
        ) : (
          fields(mode)
        )}
        {children}
      </div>
    </Dialog>
  );
}
