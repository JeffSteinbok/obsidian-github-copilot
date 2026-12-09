import type { SessionEvent } from "@microsoft/copilot-sdk";
import { reduceEvent } from "./sessionEvents";

const assistant = { id: "assistant", role: "assistant" as const, content: "", toolCalls: [] };
const delta = (messageId: string, deltaContent: string) => ({
  type: "assistant.message_delta", data: { messageId, deltaContent },
}) as SessionEvent;

it("returns streamed segments in arrival order without mutating prior state", () => {
  const segments = new Map([["first", "start"], ["second", "next"]]);
  const update = reduceEvent([assistant], segments, delta("first", " end"));
  expect(update?.kind).toBe("assistant");
  if (update?.kind !== "assistant") throw new Error("Expected an assistant update");
  expect(update.patch(assistant)).toEqual({ content: "start end\n\nnext", status: undefined });
  expect(update.segments).toEqual(new Map([["first", "start end"], ["second", "next"]]));
  expect(segments.get("first")).toBe("start");
});
