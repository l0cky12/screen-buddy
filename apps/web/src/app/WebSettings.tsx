"use client";

import { useEffect, useState } from "react";
import { providers, type Mode, type Provider } from "@screen-buddy/annotations";
import { KeyField, keyIssue, providerNames, Settings } from "@screen-buddy/ui";

/** An empty key means the site's own key, if it has one. */
export type Connection = { provider: Mode; apiKey: string };

interface WebSettingsProps {
  connection: Connection;
  save: (connection: Connection) => void;
  close: () => void;
}

const demo: Connection = { provider: "demo", apiKey: "" };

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

function KeyForm({ provider, connection, save, close }: WebSettingsProps & { provider: Provider }) {
  const [saved, setSaved] = useState(() => readLocal(provider));
  const [remember, setRemember] = useState(Boolean(saved));
  const [key, setKey] = useState(connection.provider === provider ? connection.apiKey : saved);
  const [available, setAvailable] = useState<Provider[] | undefined>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const name = providerNames[provider];
  const hosted = available?.includes(provider) ?? false;
  useEffect(() => {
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
  }, []);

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

  function forget() {
    if (!persist("")) return;
    const active = connection.provider === provider && connection.apiKey === saved;
    if (active) save(demo);
    setNotice(active ? "Key removed. Buddy is back in demo mode." : "Saved key removed.");
    setKey("");
    setRemember(false);
    setError("");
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
        const issue = apiKey && keyIssue(apiKey);
        if (issue) {
          setError(issue);
          return;
        }
        if ((remember || saved) && !persist(remember ? apiKey : "")) return;
        save({ provider, apiKey });
        close();
      }}
    >
      <p>
        When you ask, this server forwards one image, your question and your key to {name}. Provider
        charges may apply.
      </p>
      <KeyField
        provider={provider}
        value={key}
        change={(value) => {
          setKey(value);
          setNotice("");
          setError("");
        }}
        optional={hosted}
        placeholder={hosted ? "Leave empty to use the server key" : "Paste your key"}
      />
      {hosted && <p>This site has a {name} key. Your own key takes priority.</p>}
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
      <button className="sb-primary" disabled={available === undefined && !key}>
        Use {name}
      </button>
    </form>
  );
}

export function WebSettings(props: WebSettingsProps) {
  const { connection, save, close } = props;
  return (
    <Settings
      provider={connection.provider}
      about="Try the built-in lessons without an API key. Demo mode keeps images on your device and can’t read your own screenshots. Your browser or operating system may use an online service for voice input or read-aloud."
      useDemo={() => {
        save(demo);
        close();
      }}
      fields={(provider) => <KeyForm key={provider} provider={provider} {...props} />}
      close={close}
    />
  );
}
