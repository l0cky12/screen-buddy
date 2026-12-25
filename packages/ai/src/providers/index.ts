import type { AiProvider, ProviderId } from "../index.ts";
import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import { grok } from "./grok.ts";

export { claude, codex, grok };

export const providers: Record<ProviderId, AiProvider> = { claude, codex, grok };
