import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { App, Component } from "obsidian";
import type { CopilotService } from "../services/CopilotService";
import type { ChatState, ChatStore } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";

export interface PluginContextValue {
  app: App;
  pluginVersion: string;
  /** Owner for MarkdownRenderer child components. */
  component: Component;
  service: CopilotService;
  store: ChatStore;
  settings: () => CopilotVaultSettings;
  updateSettings: (patch: Partial<CopilotVaultSettings>) => Promise<void>;
  openSettings: () => void;
}

export const PluginContext = createContext<PluginContextValue | null>(null);

export function usePlugin(): PluginContextValue {
  const ctx = useContext(PluginContext);
  if (!ctx) throw new Error("PluginContext missing");
  return ctx;
}

export function useChat<T>(selector: (s: ChatState) => T): T {
  return useStore(usePlugin().store, selector);
}
