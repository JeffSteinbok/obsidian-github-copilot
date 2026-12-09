import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";

interface Message {
  kind: string;
  id?: number;
  method?: string;
  args?: unknown[];
  sessionId?: string;
  event?: unknown;
  value?: unknown;
  error?: string;
  info?: unknown;
}

export class HostFixture {
  private nextId = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  rejectPermission = false;
  readonly events: Message[] = [];
  readonly callbacks: Message[] = [];
  readonly disconnections: Message[] = [];
  readonly ready: Promise<void>;
  constructor(private readonly input: Writable, output: Readable, readonly exited: Promise<unknown>) {
    let ready: () => void = () => {};
    this.ready = new Promise((resolve) => { ready = resolve; });
    createInterface({ input: output }).on("line", (line) => {
      const message = JSON.parse(line) as Message;
      if (message.kind === "ready") ready();
      else if (message.kind === "event") this.events.push(message);
      else if (message.kind === "disconnected") this.disconnections.push(message);
      else if (message.kind === "call") {
        this.callbacks.push(message);
        if (message.method === "permission" && this.rejectPermission) {
          this.write({ kind: "reply", id: message.id, error: "Permission callback failed" });
        } else {
          this.write({ kind: "reply", id: message.id, value: message.method === "permission" ? { kind: "approved" } : "note body" });
        }
      } else if (message.kind === "reply" && message.id !== undefined) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending?.reject(Object.assign(new Error(message.error), { info: message.info }));
        else pending?.resolve(message.value);
      }
    });
  }

  write(message: object): void {
    this.input.write(`${JSON.stringify(message)}\n`);
  }

  call(method: string, ...args: unknown[]): Promise<unknown> {
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.write({ kind: "call", id, method, args });
    return result;
  }

  async close(): Promise<void> {
    this.input.end();
    await this.exited;
  }
}
