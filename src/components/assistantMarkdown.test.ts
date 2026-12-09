import DOMPurify from "dompurify";
import { renderAssistantMarkdown } from "./assistantMarkdown";

it("returns an empty fragment owned by the destination document when sanitization yields no fragment", () => {
  const ownerDocument = document.implementation.createHTMLDocument();
  const sanitize = vi.spyOn(DOMPurify, "sanitize").mockReturnValueOnce(null as never);
  vi.stubGlobal("createFragment", () => document.createDocumentFragment());

  try {
    const fragment = renderAssistantMarkdown("**Hello**", ownerDocument);
    expect(fragment.ownerDocument).toBe(ownerDocument);
    expect(fragment.childNodes).toHaveLength(0);
  } finally {
    sanitize.mockRestore();
    vi.unstubAllGlobals();
  }
});
