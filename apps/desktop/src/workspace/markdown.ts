/**
 * The little Markdown AI answers use: paragraphs, bullet and numbered lists, headings, bold,
 * italics and code. Parsed into plain data and rendered as React elements, never as HTML, so an
 * answer can't inject markup.
 */
export type Inline = { kind: "text" | "strong" | "em" | "code"; text: string };
export type Block =
  | { kind: "p"; lines: Inline[][] }
  | { kind: "heading"; text: Inline[] }
  | { kind: "ul" | "ol"; items: Inline[][] };

const inlinePattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*)/g;

export function parseInline(text: string): Inline[] {
  return text
    .split(inlinePattern)
    .filter(Boolean)
    .map((part): Inline => {
      if (/^(\*\*|__).+\1$/.test(part)) return { kind: "strong", text: part.slice(2, -2) };
      if (/^`.+`$/.test(part)) return { kind: "code", text: part.slice(1, -1) };
      if (/^\*.+\*$/.test(part)) return { kind: "em", text: part.slice(1, -1) };
      return { kind: "text", text: part };
    });
}

const bullet = /^\s*[-*•]\s+(.*)$/;
const numbered = /^\s*\d+[.)]\s+(.*)$/;
const heading = /^\s*#{1,6}\s+(.*)$/;

export function parseMarkdown(markdown: string): Block[] {
  const blocks: Block[] = [];
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const last = blocks.at(-1);
    const item = bullet.exec(line) ?? numbered.exec(line);
    if (!line.trim()) blocks.push({ kind: "p", lines: [] });
    else if (heading.test(line))
      blocks.push({ kind: "heading", text: parseInline(heading.exec(line)![1]!) });
    else if (item) {
      const kind = bullet.test(line) ? "ul" : "ol";
      if (last?.kind === kind) last.items.push(parseInline(item[1]!));
      else blocks.push({ kind, items: [parseInline(item[1]!)] });
    } else if (last?.kind === "p") last.lines.push(parseInline(line.trim()));
    else blocks.push({ kind: "p", lines: [parseInline(line.trim())] });
  }
  return blocks.filter((b) => b.kind !== "p" || b.lines.length);
}
