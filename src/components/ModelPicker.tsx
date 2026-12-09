import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { labelFor, shortBadge, type ModelOption } from "../services/models";
import { COPILOT_ICON } from "../icons";
import { Icon } from "./Icon";

interface Props {
  options: ModelOption[];
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

function groupOptions(options: ModelOption[], filter: string) {
  const q = filter.trim().toLowerCase();
  const visible = q ? options.filter((o) => `${o.label} ${o.vendor ?? ""} ${o.value}`.toLowerCase().includes(q)) : options;
  const groups: Array<{ title: string; items: ModelOption[] }> = [];
  const fusion = visible.filter((o) => o.group === "fusion");
  if (fusion.length) groups.push({ title: "Copilot Fusion", items: fusion });
  const auto = visible.filter((o) => o.group === "auto");
  if (auto.length) groups.push({ title: "Automatic", items: auto });
  const byVendor = new Map<string, ModelOption[]>();
  for (const o of visible.filter((o) => o.group === "model")) {
    const key = o.vendor ?? "Models";
    byVendor.set(key, [...(byVendor.get(key) ?? []), o]);
  }
  for (const [title, items] of byVendor) groups.push({ title, items });
  return groups;
}

export function ModelPicker({ options, value, disabled, onChange, triggerRef }: Props) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});
  const root = useRef<HTMLDivElement>(null);
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? localTrigger;
  const popover = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupOptions(options, filter), [options, filter]);
  const isFusion = value.startsWith("fusion:");

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (root.current?.contains(target) || popover.current?.contains(target)) return;
      setOpen(false);
    };
    const ownerDocument = root.current?.ownerDocument;
    ownerDocument?.addEventListener("mousedown", onDown);
    return () => ownerDocument?.removeEventListener("mousedown", onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const pickerWindow = root.current?.ownerDocument.defaultView;
    if (!pickerWindow) return;
    const updatePosition = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 12;
      const spaceAbove = Math.max(0, rect.top - margin);
      const spaceBelow = Math.max(0, pickerWindow.innerHeight - rect.bottom - margin);
      const openAbove = spaceAbove >= 240 || spaceAbove >= spaceBelow;
      const maxHeight = Math.max(120, Math.min(420, openAbove ? spaceAbove : spaceBelow));
      const width = Math.min(380, pickerWindow.innerWidth - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, pickerWindow.innerWidth - width - margin));
      setPopoverStyle({
        position: "fixed",
        left,
        width,
        maxHeight,
        ...(openAbove
          ? { bottom: pickerWindow.innerHeight - rect.top + 6 }
          : { top: rect.bottom + 6 }),
      });
    };
    updatePosition();
    pickerWindow.addEventListener("resize", updatePosition);
    pickerWindow.addEventListener("scroll", updatePosition, true);
    return () => {
      pickerWindow.removeEventListener("resize", updatePosition);
      pickerWindow.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, trigger]);

  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setFilter("");
  };

  return (
    <div className="gcv-picker" ref={root}>
      <button
        ref={trigger}
        className={`gcv-chip ${isFusion ? "gcv-chip--fusion" : ""}`}
        disabled={disabled || options.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Choose model"
      >
        <Icon name={isFusion ? "sparkles" : COPILOT_ICON} />
        <span className="gcv-chip__text">{options.length ? labelFor(value, options) : "Loading models…"}</span>
        <Icon name="chevron-down" className="gcv-chip__chev" />
      </button>
      {open && root.current && createPortal(
        <div
          ref={popover}
          className="gcv-popover"
          style={popoverStyle}
          role="listbox"
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        >
          <input
            className="gcv-popover__search"
            placeholder="Search models"
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="gcv-popover__list">
            {!filter && (
              <button className={`gcv-option ${value === "" ? "is-selected" : ""}`} role="option" aria-selected={value === ""} onClick={() => choose("")}>
                <span className="gcv-option__label">Default</span>
                <span className="gcv-option__desc">Use Copilot's default model</span>
              </button>
            )}
            {groups.map((g) => (
              <div key={g.title} className={`gcv-group ${g.title === "Copilot Fusion" ? "gcv-group--fusion" : ""}`}>
                <div className="gcv-group__title">{g.title}</div>
                {g.items.map((o) => (
                  <button
                    key={o.value}
                    className={`gcv-option ${o.value === value ? "is-selected" : ""}`}
                    role="option"
                    aria-selected={o.value === value}
                    onClick={() => choose(o.value)}
                  >
                    <span className="gcv-option__label">
                      <span className="gcv-option__name">{o.group === "fusion" ? o.label.replace("Copilot Fusion · ", "") : o.label}</span>
                      {o.badge && (
                        <span className="gcv-option__badge" title={o.badge}>
                          {shortBadge(o.badge)}
                        </span>
                      )}
                      {o.value === value && <Icon name="check" className="gcv-option__check" />}
                    </span>
                    {o.description && <span className="gcv-option__desc">{o.description}</span>}
                  </button>
                ))}
              </div>
            ))}
            {groups.length === 0 && <div className="gcv-empty-hint">No models match “{filter}”.</div>}
          </div>
        </div>,
        root.current.ownerDocument.body,
      )}
    </div>
  );
}
