import { useEffect, useState } from "react";

export function ThinkingIndicator({ status }: { status: string }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const startedAt = performance.now();
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((performance.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="gcv-status" role="timer" aria-label={status} title={status}>
      <span className="gcv-dots" aria-hidden="true">
        {Array.from({ length: 8 }, (_, index) => (
          <span key={index} style={{ animationDelay: `${index * 75}ms` }} />
        ))}
      </span>
      <span>{seconds}s</span>
    </div>
  );
}
