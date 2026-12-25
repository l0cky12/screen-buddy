import { useEffect, useRef, useState, type ReactNode } from "react";
import { ask, signIn, providerIds, type AiError, type ProviderId } from "@screen-buddy/ai";
import { providers } from "@screen-buddy/ai/providers";
import { Check, Copy, ExternalLink, LoaderCircle, TriangleAlert } from "lucide-react";
import {
  copy,
  describe,
  firstQuestion,
  howToOpen,
  installFailure,
  installProblem,
  signInSteps,
  terms,
  termsChecked,
  tutorPrompt,
  type Os,
  type Problem,
} from "./messages";
import {
  detectCli,
  findClis,
  finishSetup,
  installCli,
  installOptions,
  logStep,
  openLink,
  prepareDirs,
  setupMode,
  signInConsole,
  tauriSpawn,
  versionOf,
  type InstallOptions,
  type SetupMode,
} from "./native";
// Workstream (b)'s `status` from "@screen-buddy/ai" replaces this shim when it merges.
import { status } from "./status";
import "./wizard.css";

type Screen = "choose" | "install" | "manual" | "signin" | "ask";
/** `broken`: found, but its version command failed, so it gets installed again. */
type Card = "ready" | "missing" | "broken";
type Trouble = Pick<Problem, "title" | "body"> & { blocked?: boolean };

const stepNames = ["Pick your AI", "Sign in", "Try it"];
const stepOf: Record<Screen, number> = { choose: 0, install: 0, manual: 0, signin: 1, ask: 2 };
const since = (start: number) => `${Math.round(performance.now() - start)} ms`;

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

function Alert({ trouble }: { trouble: Trouble | null }) {
  if (!trouble) return null;
  return (
    <div className="trouble" role="alert">
      <TriangleAlert size={20} aria-hidden />
      <div>
        <strong>{trouble.title}</strong>
        <p>{trouble.body}</p>
      </div>
    </div>
  );
}

/** A command to paste, with a copy button. Selecting the text also works if copying is blocked. */
function Command({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="command">
      <code aria-label={label}>{text}</code>
      <button
        className="quiet small-button"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function Wizard() {
  const [screen, setScreen] = useState<Screen>("choose");
  const [cards, setCards] = useState<Partial<Record<ProviderId, Card>>>({});
  const [mode, setMode] = useState<SetupMode | null>(null);
  const [id, setId] = useState<ProviderId>("claude");
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [agreed, setAgreed] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [options, setOptions] = useState<InstallOptions | null>(null);
  const [question, setQuestion] = useState(firstQuestion);
  const [answer, setAnswer] = useState("");
  const [answered, setAnswered] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { label: name, maker, product } = copy[id];
  const os: Os = mode?.os ?? "windows";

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
    const start = performance.now();
    // The cards wait only for file checks. Version commands ran 3-17 s on a first launch, so they
    // run afterwards and can only turn a ready card into a broken one.
    void findClis().then(
      (found) => {
        setCards((now) => ({
          ...Object.fromEntries(providerIds.map((p) => [p, found[p] ? "ready" : "missing"])),
          ...now,
        }));
        void logStep(`found ${providerIds.map((p) => `${p}=${found[p] ? "yes" : "no"}`).join(" ")} (${since(start)})`);
        for (const provider of providerIds.filter((p) => found[p])) {
          void detectCli(provider).then(
            (result) => {
              const version = versionOf(result);
              void logStep(`version ${provider}=${result.state}${version ? `@${version}` : ""} (${result.elapsedMs} ms)`);
              if (result.state !== "installed") setCards((now) => ({ ...now, [provider]: "broken" }));
            },
            () => {},
          );
        }
      },
      (error: unknown) => {
        // If the check cannot run, every card offers to install: the student can still go on.
        setDetails(String(error));
        setCards(Object.fromEntries(providerIds.map((p) => [p, "missing"])));
      },
    );
  }, []);

  async function pick(next: ProviderId) {
    setId(next);
    void logStep(`picked ${next}`);
    if (cards[next] === "ready") return go("signin");
    go("install");
    await install(next);
  }

  async function install(target: ProviderId) {
    setTrouble(null);
    setBusy(`Downloading and setting up ${copy[target].label}…`);
    let output = "";
    let code: number | null | undefined;
    try {
      for await (const event of installCli(target)) {
        if (event.type === "stdout" || event.type === "stderr") output += event.chunk;
        else if (event.type === "exit") code = event.code;
        else output += `${event.detail}\n`;
      }
    } catch (error) {
      output += String(error);
    }
    const found = await findClis().catch(() => null);
    setBusy(null);
    // What counts is that the program is now where the app looks, whatever the exit code said.
    if (found?.[target]) {
      setCards((now) => ({ ...now, [target]: "ready" }));
      void logStep(`installed ${target} (exit ${code})`);
      return go("signin");
    }
    const failure = code === undefined && !output.trim() ? "other" : installFailure(output);
    void logStep(`install failed for ${target}: exit ${code}, ${failure}`);
    setDetails(output);
    setTrouble({ ...installProblem(failure, target), blocked: failure === "blocked" });
  }

  async function showManual() {
    go("manual");
    setOptions(null);
    try {
      setOptions(await installOptions(id));
    } catch (error) {
      setDetails(String(error));
    }
  }

  async function checkAgain() {
    setTrouble(null);
    setBusy(`Looking for ${name}…`);
    const found = await findClis().catch(() => null);
    setBusy(null);
    if (found?.[id]) {
      setCards((now) => ({ ...now, [id]: "ready" }));
      void logStep(`found ${id} after a manual install`);
      return go("signin");
    }
    setTrouble({
      title: `We still can't find ${name}`,
      body: "Make sure the command finished without a red error message, then check again.",
    });
  }

  async function startSignIn() {
    setTrouble(null);
    setBusy("Waiting for you to finish signing in…");
    void logStep(`sign-in started for ${id}`);
    try {
      const dirs = await prepareDirs(id);
      const code = await signInConsole(signIn(providers[id], dirs.profileDir));
      // Closing the window also exits 0, so ask the CLI itself.
      setBusy("Checking that you're signed in…");
      const start = performance.now();
      const result = await status(providers[id], tauriSpawn(60), await prepareDirs(id));
      void logStep(`sign-in ended for ${id}: console ${code}, status ${result.type} (${since(start)})`);
      if (result.type === "signed_in") return go("ask");
      if (result.type === "signed_out") {
        setDetails(result.detail);
        return setTrouble({
          title: "Sign-in didn't finish",
          body: `That's okay. Click the button to try again, and finish signing in to ${name} on the web page.`,
        });
      }
      if (result.error.kind === "not_installed") {
        go("choose");
        return setTrouble(describe(result.error, id));
      }
      // The check could not tell (offline, slow). The first question will say what is wrong.
      go("ask");
    } catch (error) {
      setDetails(String(error));
      setTrouble({ title: "We couldn't open the sign-in window", body: "Please try again." });
    } finally {
      setBusy(null);
    }
  }

  function agree(checked: boolean) {
    setAgreed((now) => ({ ...now, [id]: checked }));
    if (checked) void logStep(`terms confirmed for ${id} (wording checked ${termsChecked})`);
  }

  async function askFirstQuestion() {
    setTrouble(null);
    setAnswer("");
    setAnswered(false);
    setBusy("Thinking…");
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
      setBusy(null);
    }
  }

  const chip = (card: Card | undefined) =>
    card === undefined
      ? "Checking…"
      : card === "ready"
        ? "Ready on this computer"
        : card === "broken"
          ? "Needs a fix: we'll add it again"
          : "We'll add it for you";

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
          <Alert trouble={trouble} />
          <div className="cards">
            {providerIds.map((p) => (
              <button key={p} className="card" data-provider={p} disabled={!cards[p]} onClick={() => void pick(p)}>
                <span className="badge" aria-hidden>
                  {copy[p].badge}
                </span>
                <strong>{copy[p].label}</strong>
                <span className="maker">from {copy[p].maker}</span>
                <span className="chip" data-ready={cards[p] === "ready"}>
                  {chip(cards[p])}
                </span>
              </button>
            ))}
          </div>
          <Details text={details} />
          <p className="small">Don't have an account yet? Make one with the company's website first, then come back.</p>
        </section>
      )}

      {screen === "install" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Adding {name} to your computer
          </h1>
          {busy ? (
            <>
              <p>This takes about a minute. You don't need to do anything.</p>
              <Busy>{busy}</Busy>
            </>
          ) : (
            trouble && (
              <>
                <Alert trouble={trouble} />
                <Details text={details} />
                <div className="actions">
                  {trouble.blocked ? (
                    <>
                      <button className="primary" onClick={() => void showManual()}>
                        Show me how to add it
                      </button>
                      <button className="quiet" onClick={() => void install(id)}>
                        Try again
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="primary" onClick={() => void install(id)}>
                        Try again
                      </button>
                      <button className="quiet" onClick={() => void showManual()}>
                        Add it myself
                      </button>
                    </>
                  )}
                  <button className="quiet" onClick={() => go("choose")}>
                    Pick a different one
                  </button>
                </div>
              </>
            )
          )}
        </section>
      )}

      {screen === "manual" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Add {name} yourself
          </h1>
          {!options ? (
            details ? (
              <Details text={details} />
            ) : (
              <Busy>Getting the steps ready…</Busy>
            )
          ) : (
            <>
              <ol className="how">
                <li>
                  Open {options.shell}. {howToOpen(options.shell, os)}
                </li>
                <li>
                  Copy this line, paste it into {options.shell}, and press {os === "macos" ? "Return" : "Enter"}:
                  <Command text={options.command} label={`Command for ${options.shell}`} />
                </li>
                <li>Wait until it says it's finished. Then come back here and click Check again.</li>
              </ol>
              {options.alternatives.length > 0 && (
                <div className="alternatives">
                  <h2>If that doesn't work</h2>
                  {options.alternatives.map((alt) => (
                    <div key={alt.command}>
                      <p>
                        {alt.shell === options.shell
                          ? `Or paste this into ${alt.shell} instead:`
                          : `Or try this in ${alt.shell}. ${howToOpen(alt.shell, os)}`}
                      </p>
                      <Command text={alt.command} label={`Command for ${alt.shell}`} />
                    </div>
                  ))}
                </div>
              )}
              <p className="small">
                On a school computer these steps may be blocked too. Ask your school's IT team to install {product} from{" "}
                {maker} for you.
              </p>
              <Alert trouble={trouble} />
              {busy ? (
                <Busy>{busy}</Busy>
              ) : (
                <div className="actions">
                  <button className="primary" onClick={() => void checkAgain()}>
                    Check again
                  </button>
                  <button className="quiet" onClick={() => void openLink(id, "install").catch(() => {})}>
                    <ExternalLink size={16} aria-hidden /> {maker}'s install page
                  </button>
                  <button className="quiet" onClick={() => go("choose")}>
                    Back
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {screen === "signin" && (
        <section>
          <h1 ref={heading} tabIndex={-1}>
            Sign in to {name}
          </h1>
          <section className="terms" aria-labelledby="terms-title">
            <h2 id="terms-title">Before you sign in</h2>
            <p>
              Screen Buddy uses your own {name} account through {maker}'s {product} program, so your questions go to{" "}
              {maker} and follow {maker}'s rules.
            </p>
            <ul>
              <li>{terms[id].age}</li>
              <li>{terms[id].thirdParty}</li>
              <li>Questions you ask count toward your {name} plan's limits. Screen Buddy doesn't charge for them.</li>
            </ul>
            <button className="link" onClick={() => void openLink(id, "terms").catch(() => {})}>
              Read {maker}'s terms <ExternalLink size={14} aria-hidden />
            </button>
            <label className="confirm">
              <input
                type="checkbox"
                checked={agreed[id] ?? false}
                disabled={busy !== null}
                onChange={(e) => agree(e.target.checked)}
              />
              <span>{terms[id].confirm}</span>
            </label>
          </section>
          <ol className="how">
            {signInSteps(name, os).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Alert trouble={trouble} />
          {busy ? (
            <Busy>{busy}</Busy>
          ) : (
            <div className="actions">
              <button className="primary" disabled={!agreed[id]} onClick={() => void startSignIn()}>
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
            <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} disabled={busy !== null} />
          </label>
          <Alert trouble={trouble} />
          <Details text={details} />
          {(answer || busy) && (
            <div className="answer" aria-live="polite">
              <strong>{name} says</strong>
              {answer ? <p>{answer}</p> : <Busy>{busy}</Busy>}
            </div>
          )}
          <div className="actions">
            {answered ? (
              <button className="primary" onClick={() => void finishSetup()}>
                Start using Screen Buddy
              </button>
            ) : (
              <button className="primary" disabled={busy !== null || !question.trim()} onClick={() => void askFirstQuestion()}>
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
