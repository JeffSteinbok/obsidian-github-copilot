import type { SessionEvent } from "@microsoft/copilot-sdk";
import type { ChatMessage, ToolCall } from "../store/chatStore";
import { classifyError, failure, type CopilotError } from "./errors";
import { stringify } from "./formatValue";

type FailureKind = "api" | "transport";
type EventUpdate =
  | { kind: "assistant"; patch: (message: ChatMessage) => Partial<ChatMessage>; segments?: ReadonlyMap<string, string> }
  | { kind: "start-tool"; tool: Omit<ToolCall, "status"> }
  | { kind: "complete-tool"; id: string; status: Exclude<ToolCall["status"], "running">; result?: string; error?: CopilotError }
  | { kind: "failure-kind"; failureKind?: FailureKind }
  | { kind: "notice"; error: CopilotError }
  | { kind: "fail"; error: CopilotError }
  | { kind: "idle"; aborted?: boolean };

/** Translate an SDK event without writing to the store or running turn lifecycle effects. */
export function reduceEvent(
  messages: readonly ChatMessage[], segments: ReadonlyMap<string, string>, event: SessionEvent,
  lastFailureKind?: FailureKind,
): EventUpdate | undefined {
  const fusion: unknown = event.data && "fusion" in event.data ? event.data.fusion : undefined;
  if (fusion && typeof fusion === "object" && "conversationScope" in fusion && fusion.conversationScope === "review") return;

  switch (event.type) {
    case "assistant.message_delta": {
      const { data } = event;
      const key = data.messageId ?? "_";
      const next = new Map(segments).set(key, (segments.get(key) ?? "") + (data.deltaContent ?? ""));
      return { kind: "assistant", segments: next, patch: () => ({ content: renderSegments(next), status: undefined }) };
    }
    case "assistant.message": {
      const { data } = event;
      const next = typeof data.content === "string" && data.content
        ? new Map(segments).set(data.messageId ?? "_", data.content) : segments;
      return { kind: "assistant", segments: next, patch: (m) => ({ content: renderSegments(next) || m.content, model: data.model ?? m.model }) };
    }
    case "session.auto_mode_resolved":
      if (event.data.chosenModel) return { kind: "assistant", patch: () => ({ model: event.data.chosenModel }) };
      return;
    case "assistant.reasoning_delta":
      return { kind: "assistant", patch: (m) => ({ reasoning: (m.reasoning ?? "") + (event.data.deltaContent ?? "") }) };
    case "assistant.intent":
      if (event.data.intent) return { kind: "assistant", patch: () => ({ status: `${event.data.intent}…` }) };
      return;
    case "assistant.fusion_phase_started": {
      const { data } = event;
      return { kind: "assistant", patch: () => ({
        status: `Fusion · ${data.phaseKind ?? data.role ?? "working"}${data.model ? ` · ${data.model}` : ""}`,
      }) };
    }
    case "tool.execution_start": {
      const { data } = event;
      if (data.toolName === "report_intent") return;
      return { kind: "start-tool", tool: { id: data.toolCallId, name: data.mcpToolName ?? data.toolName, args: data.arguments } };
    }
    case "tool.execution_complete": {
      const { data } = event;
      if (data.success === false && data.error?.code === "rejected") {
        return { kind: "complete-tool", id: data.toolCallId, status: "declined" };
      }
      const failed = data.success === false &&
        messages.some((message) => message.toolCalls.some((tool) => tool.id === data.toolCallId));
      return {
        kind: "complete-tool", id: data.toolCallId, status: data.success === false ? "failed" : "done",
        result: data.success === false ? data.error?.message?.split(/\r?\n/, 1)[0]?.slice(0, 200) : stringify(data.result?.content),
        error: failed ? classifyError(failure("tool-failed"), "turn") : undefined,
      };
    }
    case "model.call_failure":
      if (!event.agentId) return { kind: "failure-kind", failureKind: event.data.failureKind };
      return;
    case "session.info":
      if (!event.agentId && event.data.infoType === "model_retry") {
        return { kind: "assistant", patch: () => ({ status: "Retrying… (connection problem)" }) };
      }
      return;
    case "session.error": {
      const error = classifyError({ message: event.data.message, data: event.data }, "turn",
        !event.agentId && lastFailureKind === "transport");
      if (!event.agentId) return { kind: "fail", error };
      return { kind: "notice", error: error.kind === "model-unavailable"
        ? { ...error, message: "The requested model is unavailable." } : error };
    }
    case "session.idle":
      if (!event.agentId) {
        // The CLI aborts the turn after a rejection. Only that turn should end quietly.
        const declined = messages.some((m) => m.streaming && m.toolCalls.some((t) => t.status === "declined"));
        return { kind: "idle", aborted: event.data?.aborted && !declined };
      }
      return;
  }
}

function renderSegments(segments: ReadonlyMap<string, string>): string {
  return [...segments.values()].filter((segment) => segment.trim()).join("\n\n");
}
