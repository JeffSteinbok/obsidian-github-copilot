import type { CopilotVaultSettings } from "../types/settings";
import { createVaultTools } from "../tools/vaultTools";
import { createTextTools } from "../tools/textTools";
import { buildChildEnvironment, resolveCliPath, resolveNodePath } from "./cliPath";
import { pathFailure, type CopilotError } from "./errors";
import { SdkBridge } from "./SdkBridge";
import type { App } from "obsidian";

export type Bridge = Pick<SdkBridge, "call" | "terminate" | "canStop" | "nodeVersion" | "startupHint">;

interface Timers {
  setTimeout(callback: () => void, delay: number): number;
  clearTimeout(timer?: number): void;
}

const browserTimers: Timers = {
  setTimeout: (callback, delay) => window.setTimeout(callback, delay),
  clearTimeout: (timer) => window.clearTimeout(timer),
};

export interface CopilotDependencies extends Timers {
  createBridge: (...args: ConstructorParameters<typeof SdkBridge>) => Bridge;
  resolveCli: typeof resolveCliPath;
  resolveNode: typeof resolveNodePath;
  createTools: typeof createVaultTools;
  env: NodeJS.ProcessEnv;
  now: () => number;
  saveDefaultModel?: () => Promise<void>;
}

export function resolveDependencies(overrides: Partial<CopilotDependencies>): CopilotDependencies {
  return {
    ...browserTimers,
    createBridge: (...args) => new SdkBridge(...args),
    resolveCli: resolveCliPath,
    resolveNode: resolveNodePath,
    createTools: (app) => [...createVaultTools(app), ...createTextTools()],
    env: process.env,
    now: () => Date.now(),
    ...overrides,
  };
}

export class TimeoutError extends Error {
  constructor(message: string, readonly seconds: number) { super(message); }
}

export class PathFailure extends Error {
  constructor(readonly problem: CopilotError) { super(problem.message); }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string, timers = browserTimers): Promise<T> {
  let timer: number | undefined;
  const seconds = Math.round(ms / 1000);
  const timeout = new Promise<never>((_, reject) => {
    timer = timers.setTimeout(() => reject(new TimeoutError(`${what} timed out after ${seconds}s.`, seconds)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => timers.clearTimeout(timer));
}

export function prepareConnection(app: App, settings: CopilotVaultSettings, deps: CopilotDependencies) {
  const cli = deps.resolveCli(settings.cliPath, deps.env);
  if ("problem" in cli) throw new PathFailure(pathFailure(cli, "cli"));
  const node = deps.resolveNode(settings.nodePath, deps.env);
  if ("problem" in node) throw new PathFailure(pathFailure(node, "node"));
  const tools = new Map(deps.createTools(app).map(({ name, handler }) => [name, handler]));
  return { cliPath: cli.path, nodePath: node.path, tools, env: buildChildEnvironment(deps.env, cli.path, node.path) };
}
