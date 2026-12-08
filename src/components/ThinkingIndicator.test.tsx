import { act, render, screen } from "@testing-library/react";
import { ThinkingIndicator } from "./ThinkingIndicator";

it("keeps counting when the turn's status changes and stops on unmount", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  try {
    const { rerender, unmount } = render(<ThinkingIndicator status="Connecting" />);
    expect(screen.getByRole("timer", { name: "Connecting" })).toHaveTextContent("0s");

    act(() => vi.advanceTimersByTime(1000));
    rerender(<ThinkingIndicator status="Thinking" />);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("timer", { name: "Thinking" })).toHaveTextContent("2s");

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
