import { ArrowUpRight, Download, Laptop } from "lucide-react";
import { Buddy } from "@screen-buddy/ui";
import { WebStudy } from "./WebStudy";

const repo = "https://github.com/l0cky12/screen-buddy";

function Heading() {
  return (
    <div className="hero">
      <h1>
        Your on-screen{" "}
        <span>
          study buddy
          <svg aria-hidden="true" viewBox="0 0 333 17" preserveAspectRatio="none">
            <path
              d="M3 13C95 1 213 1 329 10C267 7 141 6 3 13Z"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <svg
          className="rays"
          viewBox="0 0 51 53"
          fill="none"
          stroke="currentColor"
          strokeWidth="5"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M8 24 13 4M22 30 39 14M28 42 47 40" />
        </svg>
      </h1>
      <p>Ask about anything on your screen. Buddy draws the explanation right on it.</p>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <a className="skip" href="#study">
        Skip to study area
      </a>
      <header className="site-header" id="home">
        <a className="brand" href="#home" aria-label="Screen Buddy home">
          <Buddy size={44} />
          Screen Buddy
        </a>
        <nav aria-label="Main">
          <a href="#how">How it works</a>
          <a className="repo" href={repo} target="_blank" rel="noreferrer">
            GitHub <ArrowUpRight size={15} />
          </a>
          <a className="desktop-link" href="#windows">
            <Download size={17} />
            <span>Get desktop app</span>
          </a>
        </nav>
      </header>
      <main>
        <Heading />
        <WebStudy />
        <section className="guide" aria-labelledby="how">
          <div>
            <h2 id="how">How it works</h2>
            <details>
              <summary>Can I try it without an API key?</summary>
              <p>
                Yes. Pick an example and tap a numbered note to see what it points to. Ask a
                follow-up or open a 3D model. These lessons work locally and use no AI credits.
              </p>
            </details>
            <details>
              <summary>How do I explain my own screen?</summary>
              <p>
                Choose OpenAI or Anthropic in Buddy settings. Upload a screenshot, paste an image or
                share a tab. Type or dictate your question, then send it. Sending captures one frame
                and ends a live share.
              </p>
            </details>
            <details>
              <summary>What leaves my device?</summary>
              <p>
                Demo mode keeps images local. In AI mode this server forwards your question and one
                image to the provider you choose. It uses your key or a key set by the host. Check
                for private information before sending.
              </p>
              <p>
                Your browser may use a separate online service for dictation or read-aloud. Both are
                optional.
              </p>
            </details>
          </div>
          <div className="windows-info">
            <Laptop size={32} aria-hidden />
            <h2 id="windows">Study across apps</h2>
            <p>
              On Windows, press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> to capture
              your screen. Buddy draws over the app you’re using. Every lesson here also works in
              the Windows app without a connection.
            </p>
            <a
              className="sb-secondary"
              href={repo + "#install-on-windows"}
              target="_blank"
              rel="noreferrer"
            >
              Windows downloads <ArrowUpRight size={17} />
            </a>
          </div>
        </section>
      </main>
      <footer>
        <span>
          <Buddy size={28} />
          Screen Buddy
        </span>
        <a href={repo + "/blob/main/LICENSE"}>Open source under MIT</a>
      </footer>
    </>
  );
}
