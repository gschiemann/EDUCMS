/**
 * The Newsroom look's local column follows the place someone set.
 *
 * With no place there is no local request and no place in the masthead; the
 * national and international columns carry on. The look never picks a place
 * of its own.
 */
import * as React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { NewsroomWidget } from "../NewsroomWidget";

jest.mock("../newsroom.css", () => ({}));
jest.mock("../v2/_shared/useElementSize", () => ({
  useElementSize: () => ({ ref: { current: null }, width: 1920, height: 1080 }),
}));
const polled: Array<{ active: boolean; url: string }> = [];
jest.mock("../use-live-feed", () => ({
  usePolledFeed: (active: boolean, buildUrl: () => string) => {
    polled.push({ active, url: buildUrl() });
    return { data: null, loading: false, error: false };
  },
}));

const ALL = ["local", "national", "world"];
/** The channels in use on the last render: scope → the place it asked for. */
function lastChannels(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const { active, url } of polled.slice(-3)) {
    const q = new URL(url).searchParams;
    out[q.get("scope")!] = active ? q.get("location") : null;
  }
  return out;
}
async function mount(config: Record<string, unknown>) {
  jest.useFakeTimers();
  const view = render(<NewsroomWidget config={config} />);
  // The typed place is applied after a short pause.
  await act(async () => { jest.advanceTimersByTime(700); });
  return view;
}

afterEach(() => {
  cleanup();
  polled.length = 0;
  jest.useRealTimers();
});

describe("Newsroom local column", () => {
  it("no place → no local request, no place in the masthead; the other columns carry on", async () => {
    const { container } = await mount({ coverage: ALL });
    expect(lastChannels()).toEqual({ local: null, national: "", world: "" });
    for (const { url } of polled) {
      expect(new URL(url).searchParams.get("location") || "").toBe("");
    }
    const edition = container.querySelector(".nr-edition")!.textContent || "";
    expect(edition.startsWith("Newsroom")).toBe(true);
    expect(edition).not.toMatch(/\d{5}/);
    expect(container.textContent).not.toContain("Local");
  });

  it("only local chosen and no place → asks for coverage, requests nothing", async () => {
    const { container } = await mount({ coverage: ["local"] });
    expect(lastChannels()).toEqual({ local: null, national: null, world: null });
    expect(container.querySelector(".nr-status")!.textContent).toContain("Choose coverage");
  });

  it("a place → the local column asks for that place and the masthead names it", async () => {
    const { container } = await mount({ coverage: ALL, newsLocation: "75001" });
    expect(lastChannels()).toEqual({ local: "75001", national: "", world: "" });
    expect(container.querySelector(".nr-edition")!.textContent).toContain("75001");
  });
});
