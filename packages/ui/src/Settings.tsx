"use client";

import { useEffect, useState } from "react";
import { providers, type Mode, type Provider } from "@screen-buddy/annotations";
import { Dialog } from "./Dialog";

export type Connection = { provider: "demo" } | { provider: Provider; apiKey: string };
export const providerNames = { demo: "Demo", openai: "OpenAI", anthropic: "Anthropic" };

interface SettingsProps {
  connection: Connection;
  save: (connection: Connection) => void;
  close: () => void;
  desktop?: boolean;
}

function keyName(provider: Provider) {
  return "screen-buddy:key:" + provider;
}

function readLocal(provider: Provider) {
  try {
    return localStorage.getItem(keyName(provider)) ?? "";
  } catch {
    return "";
  }
}

function ProviderFields({
  provider,
  connection,
  save,
  close,
  desktop,
}: SettingsProps & { provider: Provider }) {
  const [saved, setSaved] = useState(() => (desktop ? "" : readLocal(provider)));
  const [remember, setRemember] = useState(Boolean(saved));
  const [key, setKey] = useState(connection.provider === provider ? connection.apiKey : saved);
  const [available, setAvailable] = useState<Provider[] | undefined>(desktop ? [] : undefined);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const name = providerNames[provider];
  const hosted = available?.includes(provider);
  useEffect(() => {
    if (desktop) return;
    const request = new AbortController();
    fetch("/api/explain", { cache: "no-store", signal: request.signal })
      .then((response) => response.json())
      .then((data) => {
        if (!request.signal.aborted)
          setAvailable(
            providers.filter((p) => Array.isArray(data?.providers) && data.providers.includes(p)),
          );
      })
      .catch(() => {
        if (!request.signal.aborted) setAvailable([]);
      });
    return () => request.abort();
  }, [desktop]);

  function persist(value: string) {
    try {
      if (value) localStorage.setItem(keyName(provider), value);
      else localStorage.removeItem(keyName(provider));
      setSaved(value);
      return true;
    } catch {
      setError(
        "This browser blocked storage. Check your privacy settings or leave the key unsaved.",
      );
      return false;
    }
  }

  return (
    <form
      className="sb-fields"
      onSubmit={(event) => {
        event.preventDefault();
        const apiKey = key.trim();
        if (!apiKey && !hosted) {
          setError("Enter a key to use " + name + ".");
          return;
        }
        if (apiKey && !/^[!-~]{8,512}$/.test(apiKey)) {
          setError("Check your API key for missing characters or spaces.");
          return;
        }
        if (!desktop && (remember || saved) && !persist(remember ? apiKey : "")) return;
        save({ provider, apiKey });
        close();
      }}
    >
      <p>
        {desktop
          ? `When you ask, the app sends a screenshot and your question to ${name}. Your key stays in memory until you quit or change modes.`
          : `When you ask, this server forwards one image, your question and your key to ${name}. Provider charges may apply.`}
      </p>
      <label className="sb-key-label">
        {name} API key {hosted ? "(optional)" : ""}
        <input
          type="password"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(event) => {
            setKey(event.target.value);
            setNotice("");
            setError("");
          }}
          placeholder={hosted ? "Leave empty to use the server key" : "Paste your key"}
          maxLength={512}
        />
      </label>
      {hosted && <p>This site has a {name} key. Your own key takes priority.</p>}
      {!desktop && (
        <>
          <label className="sb-remember">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember key on this device
          </label>
          {remember && (
            <small>This browser stores the key as plain text. Use only on a private device.</small>
          )}
          {saved && (
            <button
              type="button"
              className="sb-forget"
              onClick={() => {
                if (persist("")) {
                  const active = connection.provider === provider && connection.apiKey === saved;
                  if (active) save({ provider: "demo" });
                  setNotice(
                    active ? "Key removed. Buddy is back in demo mode." : "Saved key removed.",
                  );
                  setKey("");
                  setRemember(false);
                  setError("");
                }
              }}
            >
              Forget saved key
            </button>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="sb-field-error">
          {error}
        </p>
      )}
      <button className="sb-primary" disabled={available === undefined && !key}>
        Use {name}
      </button>
    </form>
  );
}

export function Settings({ connection, close, save, desktop = false }: SettingsProps) {
  const [mode, setMode] = useState<Mode>(connection.provider);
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
            <p>
              {desktop
                ? "Use the overlay and explore 3D shapes. To analyze the contents of a screenshot, choose a provider."
                : "Try the built-in lessons without an API key. Demo mode keeps images on your device and can’t read your own screenshots."}
            </p>
            <p>
              Your browser or operating system may use an online service for voice input or
              read-aloud.
            </p>
            <button
              type="button"
              className="sb-primary"
              onClick={() => {
                save({ provider: "demo" });
                close();
              }}
            >
              Use demo mode
            </button>
          </div>
        ) : (
          <ProviderFields
            key={mode}
            provider={mode}
            connection={connection}
            save={save}
            close={close}
            desktop={desktop}
          />
        )}
      </div>
    </Dialog>
  );
}
