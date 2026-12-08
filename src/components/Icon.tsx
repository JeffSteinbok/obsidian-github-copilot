import { useEffect, useRef } from "react";
import { setIcon } from "obsidian";

export function Icon({ name, className }: { name: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.replaceChildren();
      setIcon(ref.current, name);
    }
  }, [name]);
  return <span ref={ref} className={`gcv-icon ${className ?? ""}`} aria-hidden="true" />;
}
