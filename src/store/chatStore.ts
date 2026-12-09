import { createStore } from "zustand/vanilla";
import type { CopilotError } from "../services/errors";
import type { ModelOption } from "../services/models";

export type ConnectionState = "idle" | "starting" | "ready" | "error";

export interface ToolCall {
  id: string;
  name: string;
  args?: unknown;
  status: "running" | "done" | "failed";
  result?: string;
  error?: CopilotError;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error" | "notice";
  content: string;
  reasoning?: string;
  toolCalls: ToolCall[];
  streaming?: boolean;
  incomplete?: true;
  error?: CopilotError;
  /** Transient progress text shown while the turn runs. */
  status?: string;
  /** Fusion/model attribution reported by the runtime, when present. */
  model?: string;
}

export interface PermissionPrompt {
  id: string;
  title: string;
  detail?: string;
  kind: string;
  /** Key used for "allow for this chat". */
  sessionKey?: string;
}

export interface ChatState {
  connection: ConnectionState;
  connectionError?: CopilotError;
  stalled?: CopilotError;
  nodeVersion?: string;
  cliVersion?: string;
  login?: string;
  models: ModelOption[];
  model: string;
  messages: ChatMessage[];
  busy: boolean;
  retryMessageId?: string;
  permission?: PermissionPrompt;
}

let counter = 0;
export const newId = (prefix = "m"): string => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export function createChatStore(initial: Partial<ChatState> = {}) {
  return createStore<ChatState>()(() => ({
    connection: "idle",
    models: [],
    model: "",
    messages: [],
    busy: false,
    ...initial,
  }));
}

export type ChatStore = ReturnType<typeof createChatStore>;

/** Pure helpers that produce the next state; keeps CopilotService logic testable. */
export const chatActions = {
  addMessage(store: ChatStore, message: Omit<ChatMessage, "id" | "toolCalls"> & Partial<Pick<ChatMessage, "id" | "toolCalls">>): ChatMessage {
    const full: ChatMessage = { id: newId(), toolCalls: [], ...message };
    store.setState((s) => ({ messages: [...s.messages, full] }));
    return full;
  },

  /** The assistant message currently being streamed, creating one if needed. */
  currentAssistant(store: ChatStore): ChatMessage {
    const current = store.getState().messages.find((message) => message.role === "assistant" && message.streaming);
    if (current) return current;
    return chatActions.addMessage(store, { role: "assistant", content: "", streaming: true });
  },

  updateMessage(store: ChatStore, id: string, patch: (m: ChatMessage) => Partial<ChatMessage>): void {
    store.setState((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)) }));
  },

  appendDelta(store: ChatStore, delta: string): void {
    const msg = chatActions.currentAssistant(store);
    chatActions.updateMessage(store, msg.id, (m) => ({ content: m.content + delta }));
  },

  appendReasoning(store: ChatStore, delta: string): void {
    const msg = chatActions.currentAssistant(store);
    chatActions.updateMessage(store, msg.id, (m) => ({ reasoning: (m.reasoning ?? "") + delta }));
  },

  /** Final assistant message content replaces streamed text (they should match). */
  finalizeAssistant(store: ChatStore, content: string, model?: string): void {
    const msg = chatActions.currentAssistant(store);
    chatActions.updateMessage(store, msg.id, (m) => ({ content: content || m.content, model: model ?? m.model }));
  },

  startTool(store: ChatStore, call: Omit<ToolCall, "status">): void {
    const msg = chatActions.currentAssistant(store);
    chatActions.updateMessage(store, msg.id, (m) => ({ toolCalls: [...m.toolCalls, { ...call, status: "running" }] }));
  },

  completeTool(store: ChatStore, id: string, ok: boolean, result?: string, error?: CopilotError): void {
    store.setState((s) => ({
      messages: s.messages.map((m) =>
        m.toolCalls.some((t) => t.id === id)
          ? { ...m, toolCalls: m.toolCalls.map((t) => (t.id === id ? { ...t, status: ok ? "done" : "failed", result, error } : t)) }
          : m,
      ),
    }));
  },

  /** Close the streaming turn without claiming that unfinished tool calls succeeded. */
  endTurn(store: ChatStore, error?: CopilotError): void {
    store.setState((s) => ({
      busy: false,
      permission: undefined,
      messages: s.messages
        .map((m) =>
          m.streaming || m.toolCalls.some((t) => t.status === "running")
            ? { ...m, streaming: false, status: undefined, incomplete: m.incomplete ?? (error && m.streaming ? true as const : undefined), toolCalls: m.toolCalls.map((t) => (t.status === "running" ? { ...t, status: "failed" as const } : t)) }
            : m,
        )
        .filter((m) => !(m.role === "assistant" && !m.content && !m.reasoning && m.toolCalls.length === 0)),
    }));
  },
};
