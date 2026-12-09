import { createTextTools } from "./textTools";

const count = createTextTools()[0];

it("counts the exact draft and reports whether it fits the limit", async () => {
  expect(JSON.parse(await count.handler({ text: "a".repeat(1000), maxCharacters: 1000 }))).toEqual({
    characters: 1000, utf16CodeUnits: 1000, maxCharacters: 1000, withinLimit: true, withinUtf16Limit: true,
  });
  expect(JSON.parse(await count.handler({ text: "a".repeat(1001), maxCharacters: 1000 })).withinLimit).toBe(false);
  expect(JSON.parse(await count.handler({ text: "" }))).toEqual({ characters: 0, utf16CodeUnits: 0 });
});

it("distinguishes code points from UTF-16 units and counts line breaks exactly", async () => {
  expect(JSON.parse(await count.handler({ text: "A😀\r\nB", maxCharacters: 5 }))).toEqual({
    characters: 5, utf16CodeUnits: 6, maxCharacters: 5, withinLimit: true, withinUtf16Limit: false,
  });
});

it("rejects malformed arguments and invalid limits", async () => {
  await expect(count.handler(null)).rejects.toThrow(/object/);
  await expect(count.handler({ text: 10 })).rejects.toThrow(/string for text/);
  for (const maxCharacters of [-1, 0.5, "10", Number.MAX_SAFE_INTEGER + 1]) {
    await expect(count.handler({ text: "x", maxCharacters })).rejects.toThrow(/non-negative safe integer/);
  }
});
