import type { AiError, ProviderId } from "@screen-buddy/ai";

/** What the wizard calls each AI. Plain words: no "CLI", no "Codex". */
export const copy: Record<ProviderId, { label: string; maker: string }> = {
  claude: { label: "Claude", maker: "Anthropic" },
  codex: { label: "ChatGPT", maker: "OpenAI" },
  grok: { label: "Grok", maker: "xAI" },
};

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
      // Closing the sign-in window exits cleanly, so this is where an unfinished sign-in shows up.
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
