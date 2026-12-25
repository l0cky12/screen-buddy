import { useEffect, useRef, useState, type ReactNode } from "react";
import { ask, signIn, type AiError, type ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { copy, describe, firstQuestion, tutorPrompt, type Problem } from "./messages";
import {
  detectCli,
  detectClis,
  finishSetup,
  installCli,
  logStep,
  prepareDirs,
  setupMode,
  signInConsole,
  tauriSpawn,
  versionOf,
  type Detection,
  type SetupMode,
} from "./native";
import "./wizard.css";

type Screen = "choose" | "install" | "signin" | "ask";
type Found = Partial<Record<ProviderId, Detection>>;

const ids = Object.keys(copy) as ProviderId[];
const stepNames = ["Pick your AI", "Sign in", "Try it"];
const stepOf: Record<Screen, number> = { choose: 0, install: 0, signin: 1, ask: 2 };

function Steps({ screen }: { screen: Screen }) {
  return (
    <ol className="steps" aria-label="Setup progress">
      {stepNames.map((name, i) => (
        <li key={name} data-state={i < stepOf[screen] ? "done" : i === stepOf[screen] ? "now" : "next"}>
          <span>{i < stepOf[screen] ? <Check size={14} aria-hidden /> : i + 1}</span>
          {name}
        </li>
      ))}
    </ol>
  );
}

function Details({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <details className="details">
      <summary>Details for support</summary>
      <pre>{text.trim().slice(-2000)}</pre>
    </details>
  );
}

function Busy({ children }: { children: ReactNode }) {
  return (
    <p className="busy" role="status">
      <LoaderCircle className="spin" size={20} aria-hidden /> {children}
    </p>
  );
}

function Trouble({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="trouble" role="alert">
      <TriangleAlert size={20} aria-hidden />
      <div>
        <strong>{title}</strong>
        {children}
      </div>
    </div>
  );
}

export function Wizard() {
  const [screen, setScreen] = useState<Screen>("choose");
  const [found, setFound] = useState<Found>({});
  const [mode, setMode] = useState<SetupMode | null>(null);
  const [id, setId] = useState<ProviderId>("claude");
  const [trouble, setTrouble] = useState<Problem | null>(null);
  const [details, setDetails] = useState("");
  const [working, setWorking] = useState(false);
  const [question, setQuestion] = useState(firstQuestion);
  const [answer, setAnswer] = useState("");
  const [answered, setAnswered] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const name = copy[id].label;

  const go = (next: Screen) => {
    setTrouble(null);
    setDetails("");
    setScreen(next);
    void logStep(`screen ${next}`);
  };

  useEffect(() => {
    heading.current?.focus();
  }, [screen]);

  useEffect(() => {
    void setupMode().then(setMode, () => {});
    // Each card unlocks as soon as its own check is done; Claude's version check is the slow one.
    for (const provider of ids) {
      void detectCli(provider).then(
        (result) => {
          setFound((now) => ({ ...now, [provider]: result }));
          const version = versionOf(result);
          void logStep(`detected ${provider}=${result.state}${version ? `@${version}` : ""} (${result.elapsedMs} ms)`);
        },
        (error: unknown) => {
          // A check that cannot run is treated like a missing program: the student can still install it.
          setDetails(String(error));
          setFound((now) => ({
            ...now,
            [provider]: { provider, state: "missing", path: null, output: "", detail: String(error), elapsedMs: 0 },
          }));
        },
      );
    }
  }, []);

  async function pick(next: ProviderId) {
    setId(next);
    void logStep(`picked ${next}`);
    if (found[next]?.state === "installed") return go("signin");
    go("install");
    await install(next);
  }

  async function install(target: ProviderId) {
    setTrouble(null);
    setWorking(true);
    let output = "";
    let code: number | null | undefined;
    try {
      for await (const event of installCli(target)) {
        if (event.type === "stdout" || event.type === "stderr") output += event.chunk;
        else if (event.type === "exit") code = event.code;
        else output += `${event.detail}\n`;
      }
      const after = await detectClis();
      setFound(after);
      if (code === 0 && after[target].state === "installed") {
        void logStep(`installed ${target}`);
        return go("signin");
      }
      void logStep(`install failed for ${target}: exit ${code}, now ${after[target].state}`);
    } catch (error) {
      output += String(error);
    } finally {
      setWorking(false);
    }
    setDetails(output);
    setTrouble({
      title: `We couldn't add ${copy[target].label}`,
      body: "Check that you're online, then try again.",
      next: "choose",
    });
  }

  async function startSignIn() {
    setTrouble(null);
    setWorking(true);
    void logStep(`sign-in started for ${id}`);
    try {
      const dirs = await prepareDirs(id);
      const code = await signInConsole(signIn(providers[id], dirs.profileDir));
      void logStep(`sign-in ended for ${id} with ${code}`);
      if (code === 0) return go("ask");
      setTrouble({
        title: "Sign-in didn't finish",
        body: `That's okay. Click the button to try again, and finish signing in to ${name} on the web page.`,
        next: "signin",
      });
    } catch (error) {
      setDetails(String(error));
      setTrouble({ title: "We couldn't open the sign-in window", body: "Please try again.", next: "signin" });
    } finally {
      setWorking(false);
    }
  }

  async function askFirstQuestion() {
    setTrouble(null);
    setAnswer("");
    setAnswered(false);
    setWorking(true);
    void logStep(`ask started on ${id}`);
    const stop = (error: AiError) => {
      void logStep(`ask failed on ${id}: ${error.kind}`);
      const problem = describe(error, id);
      if (problem.next !== "ask") go(problem.next);
      setDetails(error.detail);
      setTrouble(problem);
    };
    try {
      const dirs = await prepareDirs(id);
      for await (const event of ask(
        providers[id],
        { system: tutorPrompt, prompt: question, attachments: [] },
        tauriSpawn(180),
        dirs,
      )) {
        if (event.type === "text") setAnswer(event.text);
        else if (event.type === "done") {
          setAnswer(event.answer);
          setAnswered(true);
          void logStep(`first answer shown (${id})`);
        } else stop(event.error);
      }
    } catch (error) {
      stop({ kind: "failed", detail: String(error) });
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="wizard">
      {mode && (mode.dryRunInstall || mode.searchPathOverridden) && (
        <p className="test-mode">
          Test mode:{" "}
          {[mode.searchPathOverridden && "looking in a custom folder for AI tools", mode.dryRunInstall && "installs are pretend"]
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
      <Steps screen={screen} />

      {screen === "choose" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Which AI do you use?
          </h1>
          <p>
            Screen Buddy works with an AI account you already have. Pick the one you use. Screen Buddy never sees your
            password.
          </p>
          <div className="cards">
            {ids.map((p) => {
              const checked = found[p];
              const ready = checked?.state === "installed";
              return (
                <button key={p} className="card" disabled={!checked} onClick={() => void pick(p)}>
                  <span className="badge" aria-hidden>
                    {copy[p].label[0]}
                  </span>
                  <strong>{copy[p].label}</strong>
                  <span className="maker">from {copy[p].maker}</span>
                  <span className="chip" data-ready={ready}>
                    {!checked ? "Checking…" : ready ? "Ready on this computer" : "We'll add it for you"}
                  </span>
                </button>
              );
            })}
          </div>
          {details && <Details text={details} />}
          <p className="small">Don't have an account yet? Make one with the company's website first, then come back.</p>
        </section>
      )}

      {screen === "install" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Adding {name} to your computer
          </h1>
          {working ? (
            <>
              <p>This takes about a minute. You don't need to do anything.</p>
              <Busy>Downloading and setting up {name}…</Busy>
            </>
          ) : (
            trouble && (
              <>
                <Trouble title={trouble.title}>
                  <p>{trouble.body}</p>
                </Trouble>
                <Details text={details} />
                <div className="actions">
                  <button className="primary" onClick={() => void install(id)}>
                    Try again
                  </button>
                  <button className="quiet" onClick={() => go("choose")}>
                    Pick a different one
                  </button>
                </div>
              </>
            )
          )}
        </section>
      )}

      {screen === "signin" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Sign in to {name}
          </h1>
          <ol className="how">
            <li>Click the button below.</li>
            <li>A web page opens, and a black window appears too. Sign in to {name} on the web page.</li>
            <li>When the page says you're done, come back here. The black window closes by itself.</li>
          </ol>
          {trouble && (
            <Trouble title={trouble.title}>
              <p>{trouble.body}</p>
            </Trouble>
          )}
          {working ? (
            <Busy>Waiting for you to finish signing in…</Busy>
          ) : (
            <div className="actions">
              <button className="primary" onClick={() => void startSignIn()}>
                Sign in to {name}
              </button>
              <button className="quiet" onClick={() => go("choose")}>
                Back
              </button>
            </div>
          )}
          <Details text={details} />
        </section>
      )}

      {screen === "ask" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Ask your first question
          </h1>
          <p>Try it out. You can change the question if you like.</p>
          <label className="field">
            <span>Your question</span>
            <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} disabled={working} />
          </label>
          {trouble && (
            <Trouble title={trouble.title}>
              <p>{trouble.body}</p>
            </Trouble>
          )}
          <Details text={details} />
          {(answer || working) && (
            <div className="answer" aria-live="polite">
              <strong>{name} says</strong>
              {answer ? <p>{answer}</p> : <Busy>Thinking…</Busy>}
            </div>
          )}
          <div className="actions">
            {answered ? (
              <button className="primary" onClick={() => void finishSetup()}>
                Start using Screen Buddy
              </button>
            ) : (
              <button className="primary" disabled={working || !question.trim()} onClick={() => void askFirstQuestion()}>
                Ask {name}
              </button>
            )}
          </div>
          {answered && (
            <p className="small">
              <Check size={14} aria-hidden /> You're all set. Screen Buddy will use your {name} account.
            </p>
          )}
        </section>
      )}
    </main>
  );
}
