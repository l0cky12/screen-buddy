import { parseMarkdown, type Inline } from "@screen-buddy/study";

function Inlines({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, i) => {
    if (node.type === "text") return node.text;
    if (node.type === "code") return <code key={i}>{node.text}</code>;
    const Tag = node.type;
    return (
      <Tag key={i}>
        <Inlines nodes={node.children} />
      </Tag>
    );
  });
}

/** Renders a note's Markdown as React elements. Nothing in a note is ever treated as HTML. */
export function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  if (!blocks.length) return <p className="study-muted">Nothing written yet.</p>;
  return blocks.map((block, i) => {
    switch (block.type) {
      case "heading": {
        // Notes sit under the page's h2, so note headings start at h3.
        const Tag = (["h3", "h4", "h5"] as const)[block.level - 1]!;
        return (
          <Tag key={i}>
            <Inlines nodes={block.children} />
          </Tag>
        );
      }
      case "paragraph":
        return (
          <p key={i}>
            <Inlines nodes={block.children} />
          </p>
        );
      case "list": {
        const Tag = block.ordered ? "ol" : "ul";
        return (
          <Tag key={i}>
            {block.items.map((item, k) => (
              <li key={k}>
                <Inlines nodes={item} />
              </li>
            ))}
          </Tag>
        );
      }
      case "code":
        return (
          <pre key={i}>
            <code>{block.text}</code>
          </pre>
        );
    }
  });
}
