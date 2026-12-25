import type { AiError, ProviderId } from "@screen-buddy/ai";

/**
 * What the wizard calls each AI. Plain words: no "CLI", no "Codex". `product` is the vendor's
 * name for the program, for the student to pass on to a school's IT team.
 */
export const copy: Record<ProviderId, { label: string; maker: string; badge: string; product: string }> = {
  claude: { label: "Claude", maker: "Anthropic", badge: "Cl", product: "Claude Code" },
  codex: { label: "ChatGPT", maker: "OpenAI", badge: "GPT", product: "Codex" },
  grok: { label: "Grok", maker: "xAI", badge: "Gr", product: "Grok Build" },
};

/**
 * Each vendor's terms in plain words, shown before sign-in and confirmed by the student. There
 * is no age question: the student reads the vendor's own rule and confirms it.
 *
 * Source: docs/phase0/terms.md (quotes, links and verdicts, fetched 2026-12-24). Update `checked`
 * when the wording is checked against the vendor pages again.
 */
export const terms: Record<ProviderId, { age: string; thirdParty: string; confirm: string }> = {
  claude: {
    age: "Anthropic's terms say you must be 18 or older to use a Claude account. There is no parent-permission option.",
    thirdParty:
      "Anthropic hasn't said clearly whether apps like Screen Buddy may use Claude Code with a Claude plan. If Anthropic decides it isn't allowed, it could limit your account.",
    confirm: "I've read this, and I meet Anthropic's age rule.",
  },
  codex: {
    age: "OpenAI's terms say you must be 13 or older. If you're under 18, you need a parent's or guardian's permission.",
    thirdParty:
      "OpenAI hasn't said clearly whether apps like Screen Buddy may use Codex with your ChatGPT sign-in. If OpenAI decides it isn't allowed, it could limit your account.",
    confirm: "I've read this. I meet OpenAI's age rule, and if I'm under 18, I have a parent's or guardian's permission.",
  },
  grok: {
    age: "xAI's age rule depends on your plan. With The X Subscription you must be 13 or older, and if you're under 18, a parent or guardian must give permission and agree to xAI's terms. Grok Build plans that started as Cursor plans are for people 18 or older.",
    thirdParty:
      "xAI's guides describe using Grok from other apps, which is how Screen Buddy works. xAI's terms don't mention apps like Screen Buddy directly.",
    confirm: "I've read this. I meet xAI's age rule for my plan, and if I'm under 18, I have a parent's or guardian's permission.",
  },
};
export const termsChecked = "2026-12-24";

export const firstQuestion = "In two sentences, how does photosynthesis work?";

export const tutorPrompt =
  "You are Screen Buddy, a friendly study helper for high school and college students. " +
  "Answer in plain language, in at most three short sentences.";

export type Problem = {
  title: string;
  body: string;
  /** Where "Try again" goes. */
  next: "choose" | "signin" | "ask";
};

/** Raw CLI wording is for the support details only; the student gets this. */
export function describe(error: AiError, provider: ProviderId): Problem {
  const name = copy[provider].label;
  switch (error.kind) {
    case "not_signed_in":
      return { title: "Sign-in didn't finish", body: `Let's try signing in to ${name} again.`, next: "signin" };
    case "rate_limited":
      return {
        title: `${name} needs a break`,
        body: `Your ${name} plan has reached its limit for now.${error.retryAt ? ` ${error.retryAt}.` : " Try again a little later."}`,
        next: "ask",
      };
    case "not_installed":
      return { title: `${name} isn't on this computer`, body: "Let's go back and add it.", next: "choose" };
    default:
      return { title: "That didn't work", body: "Something went wrong. Check that you're online, then try again.", next: "ask" };
  }
}

/**
 * Why a vendor installer failed, from its output. `blocked`: the computer or its network refused
 * (a school laptop's script policy, antivirus, a filtering proxy); the student needs the manual
 * steps or their IT team. `offline`: no connection. `other`: anything else.
 */
export type InstallFailure = "blocked" | "offline" | "other";

const blockedSigns = [
  /execution ?polic/i,
  /running scripts is disabled/i,
  /not digitally signed/i,
  /PSSecurityException|UnauthorizedAccess|SecurityError/i,
  /ConstrainedLanguage|language mode/i,
  /AppLocker|Device Guard|Application Control|blocked by (your )?(group policy|(system )?administrator)/i,
  /contains a virus|potentially unwanted|blocked by your antivirus/i,
  /access (is |was )?denied/i,
  /\b(403|407)\b|forbidden|proxy/i,
  /SSL|TLS|certificate/i,
];
const offlineSigns = [
  /could not resolve|remote name could not be resolved|no such host|name resolution|getaddrinfo/i,
  /unable to connect|failed to connect|network is unreachable|no internet|timed? ?out/i,
];

export function installFailure(output: string): InstallFailure {
  if (blockedSigns.some((sign) => sign.test(output))) return "blocked";
  if (offlineSigns.some((sign) => sign.test(output))) return "offline";
  return "other";
}

export function installProblem(failure: InstallFailure, provider: ProviderId): { title: string; body: string } {
  const { label, maker } = copy[provider];
  switch (failure) {
    case "blocked":
      return {
        title: "This computer blocked the download",
        body: `School computers often do this. You can add ${label} yourself in a couple of minutes, or ask your school's IT team.`,
      };
    case "offline":
      return { title: `We couldn't reach ${maker}`, body: "Check that you're online, then try again." };
    default:
      return { title: `We couldn't add ${label}`, body: `Try again, or add ${label} yourself in a couple of minutes.` };
  }
}

export type Os = "windows" | "macos" | "linux";
export type Shell = "PowerShell" | "Command Prompt" | "Terminal";

/** How to open the window the student pastes a command into. */
export function howToOpen(shell: Shell, os: Os): string {
  if (shell === "PowerShell") return "Click Start, type PowerShell, and press Enter.";
  if (shell === "Command Prompt") return "Click Start, type cmd, and press Enter.";
  return os === "macos"
    ? "Press Command and Space together, type Terminal, and press Return."
    : "Open your Terminal app.";
}

/** The sign-in window the CLI opens, as the student sees it. */
export function signInSteps(name: string, os: Os): string[] {
  const window = os === "macos" ? "a Terminal window" : "a black window";
  return [
    `Click the button below. A web page opens, with ${window} beside it.`,
    `Sign in to ${name} on the web page, then come back here. ` +
      (os === "macos" ? "You can close the Terminal window." : "The black window closes by itself."),
  ];
}
