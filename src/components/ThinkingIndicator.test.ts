import { screen } from "@testing-library/dom";
import { cleanup, mount } from "../__mocks__/mount";

afterEach(cleanup);
import { ThinkingIndicator } from "./ThinkingIndicator";

it("keeps counting when the turn's status changes and stops on unmount", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  try {
    const { component, unmount } = mount((parent) => new ThinkingIndicator(parent));
    component.update("Connecting");
    expect(screen.getByRole("timer", { name: "Connecting" })).toHaveTextContent("0s");

    vi.advanceTimersByTime(1000);
    component.update("Thinking");
    vi.advanceTimersByTime(1000);
    expect(screen.getByRole("timer", { name: "Thinking" })).toHaveTextContent("2s");

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
