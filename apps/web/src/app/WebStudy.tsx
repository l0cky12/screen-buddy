"use client";

import { useEffect, useState } from "react";
import { Study, useStudy } from "@screen-buddy/ui";
import { explainRemote } from "./explain";
import { WebSettings, type Connection } from "./WebSettings";

export function WebStudy() {
  const [connection, setConnection] = useState<Connection>({ provider: "demo", apiKey: "" });
  const study = useStudy({
    provider: connection.provider,
    sampleUrl: (id) => `/samples/${id}.webp`,
    explain: (request, signal) => explainRemote(request, connection.apiKey, signal),
  });
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      // Private browsing and restrictive storage policies can block registration.
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return (
    <Study
      study={study}
      settings={(close) => (
        <WebSettings
          connection={connection}
          save={(next) => {
            study.interrupt();
            setConnection(next);
          }}
          close={close}
        />
      )}
    />
  );
}
