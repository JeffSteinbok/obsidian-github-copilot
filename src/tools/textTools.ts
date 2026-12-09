import type { ToolDefinition } from "../services/sdkProtocol";

export function createTextTools() {
  const count: ToolDefinition & { handler(args: unknown): Promise<string> } = {
    name: "text_count",
    title: "Count text",
    description:
      "Count characters in supplied text without running a shell. Use this to verify drafts against character limits before writing them. " +
      "Returns Unicode code points as characters (not grapheme clusters) and UTF-16 code units for systems that use JavaScript-style length. " +
      "When a limit is supplied, reports whether each count fits.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Exact text to count, including any line breaks." },
        maxCharacters: { type: "integer", description: "Optional maximum to compare against both character counts." },
      },
      required: ["text"],
    },
    skipPermission: true,
    async handler(args) {
      if (typeof args !== "object" || args === null || Array.isArray(args)) {
        throw new Error("Tool arguments must be an object.");
      }
      const { text, maxCharacters } = args as Record<string, unknown>;
      if (typeof text !== "string") throw new Error("Provide a string for text.");
      if (maxCharacters !== undefined &&
        (typeof maxCharacters !== "number" || !Number.isSafeInteger(maxCharacters) || maxCharacters < 0)) {
        throw new Error("maxCharacters must be a non-negative safe integer.");
      }
      let characters = 0;
      for (let index = 0; index < text.length; index++, characters++) {
        if (text.codePointAt(index)! > 0xffff) index++;
      }
      return JSON.stringify({
        characters,
        utf16CodeUnits: text.length,
        ...(typeof maxCharacters === "number"
          ? { maxCharacters, withinLimit: characters <= maxCharacters, withinUtf16Limit: text.length <= maxCharacters }
          : {}),
      });
    },
  };
  return [count];
}
