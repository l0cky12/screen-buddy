# Phase 0: vendor terms for driving consumer subscriptions through official CLIs

Fetched: 2026-12-24 (all pages below). Sources are vendor pages and the vendors' own repos only. Quotes are exact. Ellipses mark cuts.

This is research, not legal advice. Every verdict below is a reading of the text. A lawyer or the vendor has to confirm it.

## The design under review

Screen Buddy is a desktop study app (MIT license, runs on the student's machine). It spawns the vendor's official CLI headless and reads its output:

- `claude -p --output-format stream-json` (Anthropic Claude Code)
- `codex exec --json` (OpenAI Codex CLI)
- `gemini -p` (Google Gemini CLI)
- `grok -p --output-format stream-json` (xAI Grok Build, 1.0.98)

The student signs in through the CLI's own flow. Screen Buddy never sees an API key or an OAuth token.

Two questions per vendor:

- (a) May a third-party app drive the student's consumer subscription this way?
- (b) What is the minimum account age? Verdicts for (b) are judged against students aged 14 to 18.

## Summary

| Vendor | (a) third-party app on consumer plan | (b) age, for ages 14 to 18 |
|---|---|---|
| Anthropic | UNCLEAR | BLOCKS. 18+, no parental-consent route |
| OpenAI | UNCLEAR for spawning `codex exec` on the cached login. OK through "Sign in with ChatGPT" if its terms are met | OK. 13+, under 18 needs a parent's or guardian's permission |
| Google | BLOCKS for `gemini -p`. Consumer sign-in was shut off on 2026-06-18. Its replacement, Antigravity CLI, is explicitly OK for (a) | BLOCKS. Antigravity is 18+. The Gemini API key route is also 18+ |
| xAI | OK at the documentation level. The terms themselves say nothing direct | UNCLEAR. 13+ with a parent's permission under the X Subscription terms, but 18+ under the Cursor/Grok Build terms |

---

## 1. Anthropic (Claude Code, Claude Pro/Max)

### Sources

- Claude Code "Legal and compliance": https://code.claude.com/docs/en/legal-and-compliance
- Consumer Terms of Service, "Effective Oct 8, 2025": https://www.anthropic.com/legal/consumer-terms
- Usage Policy, "Effective Dec 8, 2026": https://www.anthropic.com/legal/aup
- Agent SDK overview: https://code.claude.com/docs/en/agent-sdk/overview
- Claude Code repo license: https://github.com/anthropics/claude-code/blob/main/LICENSE.md

### (a) Third-party app on a Pro/Max plan

Which terms apply (legal and compliance page):

> Your use of Claude Code is subject to:
> * Commercial Terms of Service - for Team, Enterprise, and Claude API users
> * Consumer Terms of Service - for Free, Pro, Max, and Ultra users

Products that run Claude Code (same page):

> Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below:
> * **The Claude Code binary must not be modified.** Claude Code must be installed and run as published by Anthropic, and customers may not remove, disable, or restrict any authentication method built into it (including methods that permit signing in with a Claude account or the user's own API key).
> * **Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf.** Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential (Amazon Bedrock, Google Cloud's Agent Platform, Microsoft Foundry). That usage is billed directly to the end user under their own agreement with Anthropic or, for third-party inference providers, with the applicable provider.

Authentication and credential use (same page):

> **OAuth authentication** is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications.

> **Developers** building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow.

> ... Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above.

> Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice.

Usage limits (same page):

> Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK.

Agent SDK overview:

> Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK.

Consumer Terms, prohibited uses:

> Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise.

> To develop any products or services that compete with our Services, including to develop or train any artificial intelligence or machine learning algorithms or models or resell the Services.

Repo license (LICENSE.md):

> © Anthropic PBC. All rights reserved. Use is subject to Anthropic's Commercial Terms of Service.

Spawning the binary vs. reusing the token: Anthropic draws this line clearly. Collecting, storing or passing on Claude.ai tokens is forbidden. Signing in "to the unmodified Claude Code binary with their own Claude subscription" is expressly not prevented, "including where a platform hosts Claude Code". Screen Buddy's design is on the permitted side of that line. It also keeps the binary unmodified and leaves sign-in to Anthropic's flow.

Why the verdict is still UNCLEAR:

- The same section says Anthropic does not permit developers "to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users". A study app that sends a student's question through the student's Pro login can be read as doing exactly that. The page gives no test that separates "the user signs in to the unmodified binary" from "the developer routes requests through plan credentials".
- The Agent SDK note bans offering "claude.ai login or rate limits for their products" unless approved. Screen Buddy does not use the SDK, but the words "rate limits for their products" fit its model.
- "Running Claude Code in your products" requires the developer to accept the Commercial Terms. The examples given are hosted ("hosted sandboxes or other agent infrastructure"). It is not stated whether a desktop app that spawns a CLI the user installed counts.
- OAuth is for "ordinary use of Claude Code and other native Anthropic applications". A study tutor is not a coding use and not a native Anthropic app.
- The Consumer Terms ban "automated or non-human means ... script" unless Anthropic "otherwise explicitly permit[s] it". The legal page may be that permission. It does not say so.
- The repo LICENSE says Claude Code is under the Commercial Terms. The legal page says Pro/Max users are under the Consumer Terms. The two pages conflict.

**Verdict (a): UNCLEAR.** The binary-vs-token line favors the design, but two sentences on the same page and the SDK note cut against it. Anthropic invites exactly this question: "For questions about permitted authentication methods for your use case, please contact sales."

### (b) Minimum age

Consumer Terms, section 2:

> Minimum age. You must be at least 18 years old or the minimum age required to consent to use the Services in your location, whichever is higher.

The Consumer Terms have no parental-consent route. The Usage Policy confirms the definition and points back to the Terms:

> We define a minor or child to be any individual under the age of 18 years old, regardless of jurisdiction. Any specific age eligibility requirements for use of our products will be set out in our Terms of Service.

The Usage Policy lets organizations serve minors only through products built on the API:

> Products serving minors, including organizations providing minors with the ability to directly interact with products that incorporate our API(s), must comply with the additional guidelines outlined in our Support article and all applicable laws.

That route needs API keys and a commercial agreement. It does not help a student who signs in with their own Pro/Max account.

**Verdict (b): BLOCKS for ages 14 to 17. Minimum age 18.** A family or school account does not lower it in the consumer terms. Team or Enterprise plans fall under the Commercial Terms, and this research did not establish whether those allow minors.

---

## 2. OpenAI (Codex CLI, ChatGPT Plus/Pro)

### Sources

- Terms of Use, "Effective: January 1, 2026": https://openai.com/policies/terms-of-use/
- Service Terms, "Updated: December 14, 2026": https://openai.com/policies/service-terms/
- Sign in with ChatGPT Terms, "Effective: November 4, 2026": https://openai.com/policies/sign-in-with-chatgpt-terms/
- Codex authentication: https://developers.openai.com/codex/auth (serves learn.chatgpt.com docs)
- Codex non-interactive mode: https://developers.openai.com/codex/noninteractive
- Sign in with ChatGPT, user page: https://developers.openai.com/codex/sign-in-with-chatgpt
- SIWC plan usage for open-source apps: https://developers.openai.com/siwc/token-sharing-open-source
- SIWC Codex app-server: https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server
- Codex repo README and LICENSE (Apache-2.0): https://github.com/openai/codex

### (a) Third-party app on a ChatGPT plan

Terms of Use, "What you cannot do":

> Modify, copy, lease, sell or distribute any of our Services.

> Automatically or programmatically extract data or Output (defined below).

> Interfere with or disrupt our Services, including circumvent any rate limits or restrictions or bypass any protective measures or safety mitigations we put on our Services.

Terms of Use, registration:

> You may not share your account credentials or make your account available to anyone else and are responsible for all activities that occur under your account.

Codex authentication docs:

> Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs. Don't expose Codex execution in untrusted or public environments.

Codex non-interactive docs:

> `codex exec` reuses saved CLI authentication by default. In CI, it's common to provide credentials explicitly:

> API keys are the right default for automation because they are simpler to ...

(The rest of that sentence is inside a collapsed section of the page and did not come through in the fetch.)

Codex README:

> Run `codex` and select **Sign in with ChatGPT**. We recommend signing into your ChatGPT account to use Codex as part of your Plus, Pro, Business, Edu, or Enterprise plan.

OpenAI now runs a program for exactly this case, "Sign in with ChatGPT" (SIWC). User page:

> Sign in with ChatGPT lets you sign in to participating apps and sites with your ChatGPT account. In supported apps, eligible ChatGPT Go, Plus, Pro, and Business subscribers can also choose to use their ChatGPT plan for AI requests.

> App usage counts toward your existing plan limits. Connecting an app does not add a new allowance, and the app may have its own fees.

SIWC open-source overview:

> These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're interested in offering it in a paid or remotely hosted app, complete the interest form.

SIWC Codex app-server page (the official way to run Codex on a SIWC plan token):

> **Pass the OAuth access token to the child process.** After exchanging the authorization code, read the token response's `access_token` field. Set `ACCESS_TOKEN` in the app-server child process's environment to that value.

> Your app should read its own token file and supply the access token to the child process.

Sign in with ChatGPT Terms (binding on any developer who integrates SIWC):

> Obtain and use SIWC access and refresh tokens ("Authentication Tokens") only through OpenAI's supported sign-in flow and as authorized by the user. ... Any persistent storage of Authentication Tokens must be local and under the user's control, not in a remote or managed environment.

> 3.1 ChatGPT plan usage ... You must not enable or encourage: Creating multiple accounts, splitting usage, rotating accounts, or otherwise bypassing usage limits. Pooling, transferring, reselling, gifting, or sharing ChatGPT plan usage or Authentication Tokens, except for token handling expressly permitted by these Terms. Using one user's subscription to fulfill another user's requests.

> User control. Requests must originate from the user's local runtime or a remote runtime only that user controls.

> Connected application only. Use the user's plan only for the application they connected. Do not provide general-purpose API access for other tools or unrelated requests.

> No charge. Users must be able to use their ChatGPT plan through SIWC without paying you or upgrading to a paid version of your application.

> Send OpenAI any personal information of children under 13 or the applicable age of digital consent.

(That last line is in the list of things a developer "may not" do.)

Spawning the binary vs. reusing the token: OpenAI's docs do not address a third-party app spawning `codex exec` on the user's own cached ChatGPT login. The docs recommend API keys for "programmatic" and CI use, but as advice, not a ban. The sanctioned route is SIWC. That route reverses Screen Buddy's design: the app runs the OAuth flow, holds the token locally and passes it to `codex app-server`.

**Verdict (a): UNCLEAR for the current design. OK through SIWC if its conditions are met.**

- Spawning `codex exec` on the cached login: no clause allows it and none clearly forbids it. "Automatically or programmatically extract data or Output" could be read against it. The Codex docs steer programmatic use to API keys.
- The SIWC route is explicitly allowed for "open-source and locally hosted apps". Screen Buddy is MIT licensed and runs locally, so it appears to qualify. But Screen Buddy would have to hold OAuth tokens, which breaks the "never handles tokens" rule. It would also have to let students use their plan "without paying you or upgrading to a paid version of your application". A paid version needs OpenAI's interest form first.

### (b) Minimum age

Terms of Use, "Registration and access":

> Minimum age. You must be at least 13 years old or the minimum age required in your country to consent to use the Services. If you are under 18 you must have your parent or legal guardian's permission to use the Services.

The Codex docs list no separate age rule. The SIWC Terms only bar sending data of children under 13.

**Verdict (b): OK for ages 14 to 18, with a parent's or guardian's permission for anyone under 18. Minimum age 13, or higher where local law sets a higher age of consent.** Whether every Codex feature is open to teen accounts was not confirmed (see open questions).

---

## 3. Google (Gemini CLI, Google AI Pro, free Login with Google)

### Sources

- Gemini CLI "License, Terms of Service, and Privacy Notices" (repo doc): https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md
- Gemini CLI README: https://github.com/google-gemini/gemini-cli/blob/main/README.md
- Gemini Code Assist consumer accounts deprecation, "Last updated 2026-12-05 UTC": https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals (also served at https://developers.google.com/gemini-code-assist/resources/faqs)
- Google Antigravity Additional Terms of Service: https://antigravity.google/terms
- Antigravity FAQ: https://antigravity.google/docs/faq
- Antigravity CLI headless mode: https://antigravity.google/docs/cli/headless
- Google Terms of Service, "Effective July 30, 2026": https://policies.google.com/terms
- Google Account age requirements: https://support.google.com/accounts/answer/1350409
- Gemini API Additional Terms: https://ai.google.dev/gemini-api/terms

### (a) Third-party app on a Google consumer plan

The consumer path for `gemini -p` no longer exists. Deprecation page:

> Starting June 18, 2026, Gemini Code Assist IDE extensions stopped serving requests for the Gemini Code Assist for individuals, Google AI Pro, and Google AI Ultra tiers. This also applies to usage of Gemini CLI. As part of the deprecation, you can no longer use the **Login with Google** option to access the IDE extensions or Gemini CLI.

> Users of Gemini Code Assist consumer accounts on both Gemini Code Assist IDE extensions and Gemini CLI can migrate to the Antigravity family of products.

Gemini CLI README:

> **No free tier or Google AI plans:** Free individual access and **Google AI Pro / Ultra** (Google One) moved to Antigravity CLI on June 18, 2026

> **Enterprise Code Assist only:** Designed for **Gemini Code Assist Standard / Enterprise** licenses and **Code Assist for GitHub** on Google Cloud (your access remains unchanged).

The Gemini CLI terms doc still draws the token line:

> Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies. Such actions may be grounds for suspension or termination of your account.

The replacement is Antigravity CLI (`agy`). Its terms answer question (a) more directly than any other vendor's:

> Do not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to: (a) using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software, tools, or services outside the official Antigravity runtime; (b) modifying or bypassing the Antigravity runtime, or repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend; or (c) sharing, pooling, or reselling individual entitlements across multiple users. However, running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, skills, rules, hooks, plugins, or supported prompt extensions)—is permitted.

Google Terms of Service, on automated access:

> using automated means to access content from any of our services in violation of the machine-readable instructions on our web pages (for example, robots.txt files that disallow crawling, training, or other activities)

Spawning the binary vs. reusing the token: Google states the line most clearly of the four. Reusing OAuth tokens outside the official runtime is banned. Wrapping the unmodified CLI in a third-party UI, or running it headless, is "permitted". One caveat: (b) bans "repurposing the Antigravity harness to act as a raw model proxy". A study app that uses only the model's text answers and none of the agent features could be read that way.

**Verdict (a): BLOCKS for `gemini -p` on a consumer account.** Google says it stopped serving those requests on 2026-06-18. That is a service shutdown, not only a terms question. Gemini CLI now serves only Code Assist Standard/Enterprise and API keys. **Antigravity CLI is explicitly OK for (a)**, as long as it stays unmodified and is not used as a "raw model proxy". Screen Buddy would need an `agy` adapter in place of `gemini`.

### (b) Minimum age

Antigravity FAQ:

> Currently, Antigravity is unavailable to users under 18. If you meet the minimum age requirement, you can verify your age to continue using Antigravity.

Antigravity terms incorporate the Google Terms of Service. Google ToS:

> If you're under the age required to manage your own Google Account, you must have your parent or legal guardian's permission to use a Google Account. ... Some Google services have additional age requirements as described in their service-specific additional terms and policies.

Google Account age page:

> For all countries not listed below, 13 is the minimum age to manage your own Google Account.

> Note: These requirements may not be applicable to Google Workspace, including accounts in Google Workspace for Education domains.

Gemini API Additional Terms (the API-key route for `gemini`):

> You must be 18 years of age or older to use the APIs. You also will not use the Services as part of a website, application, or other service (collectively, "API Clients") that is directed towards or is likely to be accessed by individuals under the age of 18.

**Verdict (b): BLOCKS for ages 14 to 17. Minimum age 18 for Antigravity and for the Gemini API.** The Google Account itself starts at 13 in the US, but the AI products above it are 18+. Parental consent does not unlock Antigravity. Workspace for Education accounts follow other rules, and Gemini CLI on Code Assist Standard/Enterprise is a school or business license, not a student's consumer plan. The Gemini API clause also matters to Screen Buddy itself: an app "likely to be accessed by individuals under the age of 18" may not use the Gemini API at all.

---

## 4. xAI / SpaceXSI (Grok Build CLI, SuperGrok, X Premium, The X Subscription)

Context from xAI's own pages: Grok Build is the former Cursor ("Cursor is now Grok Build", https://grok.com/product/build). The legal pages are now under spacexsi.com. SuperGrok and X Premium are being folded into "The X Subscription".

### Sources

- Terms of Service - Consumer, "Last Updated: October 27, 2026": https://x.ai/legal/terms-of-service
- X-Subscription Consumer Terms of Service, "Last Updated: December 21, 2026": https://spacexsi.com/legal/x-subscription-terms-of-service
- Acceptable Use Policy, "Effective: August 14, 2026": https://x.ai/legal/acceptable-use-policy
- Cursor (Anysphere) Terms of Service, "Last updated September 3, 2026": https://cursor.com/terms-of-service
- Grok Build Terminal UI overview: https://docs.grok.com/build/overview
- Grok Build headless and scripting: https://docs.grok.com/build/cli/headless-scripting
- The X Subscription overview: https://docs.grok.com/x-subscription/overview
- No public source repo or LICENSE for the `grok` CLI was found. The only xai-org repo that matched was `xai-org/grok-build-plugin-cc`.

### (a) Third-party app on a SuperGrok / X Subscription plan

Grok Build Terminal UI overview:

> The Grok Build TUI runs Grok Build in your terminal as the `grok` command. Use it interactively, headlessly in scripts or bots, or through the Agent Client Protocol (ACP) in other apps.

> Headless mode is ideal for scripts, automations, or integration into other apps:

> On first launch, Grok opens your browser to sign in, and keeps you signed in after that.

Headless and scripting page. Its sample code spawns `grok` from JavaScript using the cached sign-in:

> This runs Grok as an ACP agent over JSON-RPC on stdin/stdout. The example below assumes `grok` is already authenticated locally, or `XAI_API_KEY` is set.

> `throw new Error("Run `grok login` first, or set XAI_API_KEY.");`

Acceptable Use Policy:

> Accessing the Services through unauthorized automated or non-human means, whether through a bot, script, or otherwise

> Modifying, copying, translating, leasing, selling, reselling, distributing, distilling, manipulating, using bots to access, reverse engineer, decompile, disassemble or otherwise seek to obtain the source code of our Service

> Scraping, harvesting or reselling any Input or Output, or distilling model data or Outputs

> Making high-stakes automated decisions that affect a person's safety, legal or material rights, or well-being (such as making financial credit, educational, employment, housing, insurance, legal, medical, or other important decisions about or for them)

Consumer and X-Subscription Terms, registration (same text in both):

> You may not share your account credentials or make your account available to anyone else, and are responsible for all activities that occur under your account.

Cursor Terms, restrictions:

> (iii) rent, lease, lend, or sell the Service; ... (viii) harvest, scrape, or extract data from the Service;

Spawning the binary vs. reusing the token: no xAI page talks about reusing the `grok` CLI's OAuth token in other software. xAI's docs do describe spawning the binary headless with its cached login, "in other apps".

**Verdict (a): OK at the documentation level.** xAI's docs present headless and ACP use "in other apps" as supported, and show sample code that spawns `grok` on a cached sign-in. The AUP bans only "unauthorized" automated access. The caveats: no clause in the terms speaks to third-party products on a consumer plan, and docs are not terms. "using bots to access" sits in the AUP's resale and reverse-engineering list without the "unauthorized" qualifier. Screen Buddy must not charge for Grok usage or resell output. The "educational ... decisions" line does not cover tutoring, but it would cover automated grading.

Technical note: the documented flag value is `--output-format streaming-json`. The brief's `stream-json` is not listed as a choice ("Choose `plain`, `json`, or `streaming-json`"). Check this on version 1.0.98.

### (b) Minimum age

Consumer Terms and X-Subscription Consumer Terms (same text):

> Minimum Age. You must be at least 13 years old or the minimum age required in your country to use the Service, and you must confirm that you meet the minimum age requirement. If you are a teenager between the ages of 13 and 17 years old, you must have your parent or legal guardian's permission to use the Service, and they must agree to our Terms of Service. If you are the parent or legal guardian of a minor using the Service, you and the minor accept and agree to be bound by these Terms and are responsible for all use of the Service.

Cursor (Anysphere) Terms, which still govern Cursor/Grok Build accounts outside The X Subscription:

> 2. Eligibility. You must be at least the age of majority in your jurisdiction (e.g., 18 years old in the United States) or 18 years old, whichever is higher, to use the Service.

The X-Subscription Terms say Cursor is supplied by Anysphere and that the rest of the X-Subscription Terms still apply:

> To the extent the Service provides access to Cursor, Grok Bot, or AI models not developed or owned by SpaceXSI or its affiliates ("Third-Party AI Models"), access to Cursor, Grok Bot, or the Third-Party AI Models ... is provided by Anysphere, Inc. ... All other provisions of these Terms apply to your use of the Cursor Third-Party Components as written.

**Verdict (b): UNCLEAR.** On The X Subscription, the text reads as 13+, with a parent's or guardian's permission and the parent agreeing to the terms. On a legacy Grok Build (Cursor) plan, it is 18+. The pages do not settle which minimum applies to the `grok` CLI for a 14 to 17 year old on The X Subscription.

---

## Blockers

1. **Anthropic age.** Claude Pro/Max requires 18+, with no parental-consent route. Claude cannot be offered to high school students under 18 through their own subscription.
2. **Google service shutdown.** `gemini -p` with Login with Google stopped working for free, AI Pro and Ultra accounts on 2026-06-18. The Gemini adapter as specified will not work for consumers. Its replacement, Antigravity CLI, is allowed for (a) but is 18+.
3. **Google age.** Antigravity and the Gemini API are both 18+. The Gemini API terms also bar apps "likely to be accessed by individuals under the age of 18".
4. **OpenAI token custody, if the SIWC route is chosen.** The only route OpenAI explicitly allows needs Screen Buddy to hold OAuth tokens locally, which breaks the "never handles tokens" rule. Plan usage must also be free to the student ("without paying you or upgrading to a paid version"), or OpenAI must approve a paid app through its interest form.
5. **Anthropic wording conflict.** The legal page both permits a user "signing in to the unmodified Claude Code binary" inside a platform and bans developers routing requests "through Free, Pro, Max, or Ultra plan credentials on behalf of their users". Until Anthropic resolves this in writing, shipping a Claude adapter risks enforcement "without prior notice".

Only OpenAI clearly serves 14 to 17 year olds, and only with a parent's permission. xAI may, depending on which terms govern Grok Build.

## Open questions for a lawyer or the vendor

Anthropic

1. Does a desktop app that spawns a user-installed, unmodified `claude -p`, with sign-in completed in Anthropic's own flow, count as "routing requests through ... plan credentials on behalf of their users"? Or does it count as an end user "signing in to the unmodified Claude Code binary with their own Claude subscription"?
2. Does "running Claude Code in your products" cover a local desktop app, so that the developer must accept the Commercial Terms? Does that hold when the student installs the CLI rather than the app bundling it?
3. Is non-coding use (study help) "ordinary use of Claude Code"?
4. Which terms govern Claude Code for Pro/Max users: the Consumer Terms (legal page) or the Commercial Terms (repo LICENSE.md)?
5. Does the legal page count as Anthropic "explicitly permit[ting]" scripted access under the Consumer Terms' automation clause?
6. Can students under 18 use Claude Code through a school's Claude for Education, Team or Enterprise plan?

OpenAI

7. Is spawning `codex exec` on a user's cached ChatGPT login (not SIWC) allowed for a third-party app? Or is SIWC the only allowed route for plan usage?
8. Does a desktop app reading `codex exec --json` output count as "Automatically or programmatically extract[ing] ... Output"?
9. Does Screen Buddy qualify as an "open-source and locally hosted" SIWC app? Would any paid tier, even one that never touches the AI features, break the SIWC "No charge" rule?
10. How must "a parent or legal guardian's permission" be obtained and recorded for 13 to 17 year olds, and does the app have any duty to check it? Do teen ChatGPT accounts have full Codex access?

Google

11. Is there any supported way for a consumer (free or AI Pro) to use Gemini models headless from a third-party desktop app other than Antigravity CLI?
12. Does a study app that uses Antigravity CLI only for text answers count as "repurposing the Antigravity harness to act as a raw model proxy"?
13. Will Antigravity open to users under 18, or to Workspace for Education accounts?

xAI

14. Which terms govern the `grok` CLI for a user on The X Subscription: the X-Subscription Terms (13+ with consent) or the Cursor Terms (18+)?
15. Do the Grok Build docs that describe headless use "in other apps" count as authorization under the AUP's "unauthorized automated or non-human means" clause? Does that cover a commercial third-party app on a consumer plan?
16. Is there a public LICENSE or EULA for the `grok` CLI binary itself?

All vendors

17. COPPA, FERPA and state student-privacy laws apply to Screen Buddy itself whatever the vendor terms say. This is out of scope here, but it needs its own review before any school-age launch.
