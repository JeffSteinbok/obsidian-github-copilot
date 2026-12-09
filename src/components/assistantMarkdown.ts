import DOMPurify from "dompurify";
import { Marked, type Tokens } from "marked";

const htmlEntities: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => htmlEntities[char]);
}

function externalLink(href: string, label: string): string {
  if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href)) return label;
  return `<a class="external-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

const markdown = new Marked({
  renderer: {
    html: () => "",
    link({ href, tokens }: Tokens.Link) {
      return externalLink(href, this.parser.parseInline(tokens));
    },
    image({ href, text }: Tokens.Image) {
      const label = escapeHtml(text || "Image");
      return /^https?:\/\/|^\/\//i.test(href)
        ? externalLink(href.startsWith("//") ? `https:${href}` : href, `View image: ${label}`)
        : label;
    },
  },
  extensions: [{
    name: "wikiLink",
    level: "inline",
    start: (source) => source.indexOf("[["),
    tokenizer(source) {
      const match = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(source);
      if (!match || !match[1].trim() || this.lexer.state.inLink) return;
      return { type: "wikiLink", raw: match[0], target: match[1].trim(), label: match[2] ?? match[1] };
    },
    renderer(token) {
      const target: unknown = token.target;
      const label: unknown = token.label;
      if (typeof target !== "string" || typeof label !== "string") return "";
      return `<a class="internal-link" href="#" data-href="${escapeHtml(target)}">${escapeHtml(label)}</a>`;
    },
  }],
});

export function renderAssistantMarkdown(content: string, ownerDocument: Document): DocumentFragment {
  return DOMPurify.sanitize(markdown.parse(content, { async: false }), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "a", "blockquote", "br", "code", "del", "em", "h1", "h2", "h3", "h4", "h5", "h6",
      "hr", "li", "ol", "p", "pre", "strong", "table", "tbody", "td", "th", "thead", "tr", "ul",
    ],
    ALLOWED_ATTR: ["class", "data-href", "href", "rel", "start", "target"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  }) ?? ownerDocument.importNode(createFragment());
}
