import { apiVersion, Component, Menu, Notice, setTooltip } from "obsidian";
import { ChatInput } from "./ChatInput";
import { COPILOT_ICON } from "../icons";
import { BUILD_COMMIT } from "../buildInfo";
import { supportDiagnosticText } from "../services/bugReport";
import type { ChatMessage, ChatState } from "../store/chatStore";
import { ErrorCallout } from "./ErrorCallout";
import { createIcon, replaceIcon } from "./Icon";
import { MessageBubble } from "./MessageBubble";
import { ModelPicker } from "./ModelPicker";
import { PermissionPrompt } from "./PermissionPrompt";
import type { PluginContextValue } from "./context";

const SUGGESTIONS = [
  { icon: "file-text", text: "Summarize the note I have open" },
  { icon: "search", text: "Find my notes about " },
  { icon: "list-checks", text: "List the open action items in this note" },
  { icon: "link", text: "Suggest related notes I should link from this one" },
];

export class ChatPanel extends Component {
  readonly el: HTMLDivElement;
  private readonly dot: HTMLSpanElement;
  private readonly connectionStatus: HTMLSpanElement;
  private readonly newChat: HTMLButtonElement;
  private readonly scroller: HTMLDivElement;
  private readonly composer: ChatInput;
  private readonly picker: ModelPicker;
  private readonly noteChip: HTMLButtonElement;
  private readonly noteIcon: HTMLSpanElement;
  private readonly noteLabel: HTMLSpanElement;
  private includeNote = true;
  private pinned = true;
  private banner?: HTMLElement;
  private bannerCallout?: ErrorCallout;
  private stalled?: ErrorCallout;
  private permission?: PermissionPrompt;
  private welcome?: { scope: Component; el: HTMLDivElement; buttons: HTMLButtonElement[] };
  private readonly bubbles = new Map<string, MessageBubble>();

  constructor(parent: HTMLElement, private readonly context: PluginContextValue) {
    super();
    const { service, updateSettings, openSettings } = context;
    this.el = parent.createDiv({ cls: "gcv-panel" });
    const header = this.el.createEl("header", { cls: "gcv-header" });
    const title = header.createDiv({ cls: "gcv-header__title" });
    createIcon(title, COPILOT_ICON);
    title.createSpan({ text: "Copilot" });
    title.createSpan({ cls: "gcv-header__version", text: `v${context.pluginVersion}` });
    this.dot = title.createSpan();
    this.connectionStatus = title.createSpan({ cls: "gcv-header__status", attr: { "aria-live": "polite" } });
    const actions = header.createDiv({ cls: "gcv-header__actions" });
    this.newChat = actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "New chat" } });
    createIcon(this.newChat, "square-pen");
    this.registerDomEvent(this.newChat, "click", () => void service.newChat());
    const more = actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "More options" } });
    createIcon(more, "more-vertical");
    this.registerDomEvent(more, "click", (event) => {
      new Menu()
        .addItem((item) => item.setTitle("Copy diagnostics").setIcon("clipboard-copy")
          .onClick(() => void this.copyDiagnostics()))
        .addItem((item) => item.setTitle("Settings").setIcon("settings").onClick(openSettings))
        .showAtMouseEvent(event);
    });
    this.el.createDiv({ cls: "gcv-disclaimer", text: "Unofficial Copilot plugin · Not affiliated with GitHub or Microsoft" });
    this.scroller = this.el.createDiv({ cls: "gcv-messages" });
    this.registerDomEvent(this.scroller, "scroll", () => {
      const el = this.scroller;
      this.pinned = (!!this.welcome && !this.permission && !this.stalled) ||
        el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    });

    this.composer = this.addChild(new ChatInput(this.el, (text) => {
      this.pinned = true;
      return service.send(text, { includeActiveNote: this.includeNote });
    }, () => void service.stop()));
    this.picker = this.addChild(new ModelPicker(this.composer.controls, (value) => {
      void updateSettings({ model: value }).then(() => service.setModel(value));
    }));
    this.noteChip = this.composer.controls.createEl("button", { cls: "gcv-chip gcv-chip--toggle is-on" });
    this.noteIcon = createIcon(this.noteChip, "file-text");
    this.noteLabel = this.noteChip.createSpan({ cls: "gcv-chip__text" });
    this.registerDomEvent(this.noteChip, "click", () => {
      this.includeNote = !this.includeNote;
      replaceIcon(this.noteIcon, this.includeNote ? "file-text" : "file-x");
      this.updateNoteChip();
    });
    this.updateNoteChip();
  }

  onload(): void {
    const { app, store } = this.context;
    const setNote = (name?: string) => { this.noteLabel.textContent = name ?? "No note open"; };
    setNote(app.workspace.getActiveFile()?.basename);
    this.registerEvent(app.workspace.on("file-open", (file) => setNote(file?.basename)));
    this.update(store.getState());
    this.register(store.subscribe((state, previous) => this.update(state, previous)));
  }

  onunload(): void {
    this.el.remove();
  }

  private async copyDiagnostics(): Promise<void> {
    try {
      const ownerWindow = this.el.ownerDocument.defaultView;
      if (!ownerWindow) throw new Error("Clipboard window unavailable");
      await ownerWindow.navigator.clipboard.writeText(supportDiagnosticText({
        pluginVersion: this.context.pluginVersion, buildCommit: BUILD_COMMIT, obsidianVersion: apiVersion,
      }));
      new Notice("Copied Copilot diagnostics");
    } catch {
      new Notice("Could not copy Copilot diagnostics");
    }
  }

  private updateNoteChip(): void {
    this.noteChip.toggleClass("is-on", this.includeNote);
    this.noteChip.setAttribute("aria-pressed", String(this.includeNote));
    setTooltip(this.noteChip, this.includeNote
      ? "Note context on: sends the path, not the contents. Click to turn off."
      : "Note context off. Click to share the open note's path.",
    { placement: "top", classes: ["gcv-note-tooltip"] });
  }

  private update(state: ChatState, previous?: ChatState): void {
    const { connection, connectionError, messages, permission, busy, models, model, login, stalled } = state;
    const empty = messages.length === 0;
    const emptyChanged = empty !== (previous?.messages.length === 0);
    const connected = connection === "ready";
    const canSend = connected || connectionError?.kind === "cli-exited";
    if (connection !== previous?.connection || login !== previous?.login) {
      this.dot.className = `gcv-dot gcv-dot--${connection}`;
      this.dot.title = connected ? `Connected${login ? ` as ${login}` : ""}` : connection;
      this.connectionStatus.textContent = connection === "starting" ? "Connecting…" : "";
    }
    const connectionChanged = connection !== previous?.connection || connectionError !== previous?.connectionError;
    if (connectionChanged) this.updateBanner(state);
    if (connectionChanged || busy !== previous?.busy) {
      this.composer.update(busy, !canSend, canSend
        ? busy ? (this.context.settings().agentMode ? "Queue a follow-up…" : "Steer the response…") : "Ask Copilot anything about your vault…"
        : "Copilot is not connected yet", this.context.settings().agentMode);
    }
    if (connection !== previous?.connection || models !== previous?.models || model !== previous?.model ||
      (models.length === 0 && emptyChanged)) {
      const emptyLabel = this.context.settings().agentMode && empty ? "Start a chat to load models" : "Models unavailable";
      this.picker.update(models, model, !connected, emptyLabel);
    }

    if (messages !== previous?.messages) this.updateMessages(messages);
    if (this.welcome && (connectionChanged || emptyChanged)) {
      for (const button of this.welcome.buttons) button.disabled = !canSend;
    }
    if (stalled !== previous?.stalled) {
      if (this.stalled) {
        this.removeChild(this.stalled);
        this.stalled.el.remove();
        this.stalled = undefined;
      }
      if (stalled) {
        this.stalled = this.addChild(new ErrorCallout(this.scroller, this.context, {
          error: stalled, notice: true, className: "gcv-msg gcv-msg--notice",
        }));
        if (this.permission) this.scroller.insertBefore(this.stalled.el, this.permission.el);
      }
    }
    if (permission !== previous?.permission) {
      if (this.permission) {
        this.removeChild(this.permission);
        this.permission.el.remove();
        this.permission = undefined;
      }
      if (permission) {
        this.permission = this.addChild(new PermissionPrompt(this.scroller, permission, (decision) => {
          this.context.service.resolvePermission(permission.id, decision);
        }));
      }
    }
    if (emptyChanged || busy !== previous?.busy) {
      this.newChat.disabled = empty && !busy;
    }
    if (messages !== previous?.messages || permission !== previous?.permission) {
      if (empty && !permission && !stalled) {
        this.scroller.scrollTop = 0;
        this.pinned = true;
      } else if (this.pinned) {
        this.scroller.scrollTop = this.scroller.scrollHeight;
      }
    }
  }

  private updateBanner({ connection, connectionError }: ChatState): void {
    if (this.bannerCallout) {
      this.removeChild(this.bannerCallout);
      this.bannerCallout = undefined;
    }
    this.banner?.remove();
    this.banner = undefined;
    if (connection === "error" && connectionError) {
      this.bannerCallout = this.addChild(new ErrorCallout(this.el, this.context, {
        error: connectionError, className: "gcv-banner gcv-banner--error",
      }));
      this.banner = this.bannerCallout.el;
    }
    if (this.banner) this.el.insertBefore(this.banner, this.scroller);
  }

  private updateMessages(messages: ChatMessage[]): void {
    const ids = new Set(messages.map((message) => message.id));
    for (const [id, bubble] of this.bubbles) {
      if (ids.has(id)) continue;
      this.removeChild(bubble);
      bubble.el.remove();
      this.bubbles.delete(id);
    }
    if (!messages.length) {
      if (!this.welcome) this.showWelcome();
      return;
    }
    if (this.welcome) {
      this.removeChild(this.welcome.scope);
      this.welcome.el.remove();
      this.welcome = undefined;
    }

    const tail = this.stalled?.el ?? this.permission?.el ?? null;
    let next = this.scroller.firstElementChild;
    for (const message of messages) {
      let bubble = this.bubbles.get(message.id);
      if (bubble && !bubble.canUpdate(message)) {
        if (next === bubble.el) next = bubble.el.nextElementSibling;
        this.removeChild(bubble);
        bubble.el.remove();
        bubble = undefined;
      }
      if (bubble) bubble.update(message);
      else {
        bubble = this.addChild(new MessageBubble(this.scroller, this.context, message, () => this.picker.activate()));
        this.bubbles.set(message.id, bubble);
      }
      if (bubble.el !== next) this.scroller.insertBefore(bubble.el, next ?? tail);
      next = bubble.el.nextElementSibling;
    }
  }

  private showWelcome(): void {
    const scope = this.addChild(new Component());
    const el = this.scroller.createDiv({ cls: "gcv-welcome" });
    this.scroller.prepend(el);
    createIcon(el.createDiv({ cls: "gcv-welcome__logo" }), COPILOT_ICON);
    el.createEl("h3", { text: "How can I help with your vault?" });
    el.createEl("p", { text: "Copilot can read, create and edit notes. Manage edit approvals in Settings." });
    const suggestions = el.createDiv({ cls: "gcv-suggestions" });
    const buttons = SUGGESTIONS.map(({ icon, text }) => {
      const button = suggestions.createEl("button", { cls: "gcv-suggestion" });
      createIcon(button, icon);
      button.createSpan({ text: text.trim() });
      scope.registerDomEvent(button, "click", () => this.composer.setDraft(text));
      return button;
    });
    this.welcome = { scope, el, buttons };
  }
}
