import { vi } from "vitest";

export const defineTool = (name: string, config: Record<string, unknown>) => ({ name, ...config });
export class CopilotClient {
  start = vi.fn();
  stop = vi.fn(async () => []);
  forceStop = vi.fn();
}
export const RuntimeConnection = { forSpawnedStdio: vi.fn((o: unknown) => o) };
