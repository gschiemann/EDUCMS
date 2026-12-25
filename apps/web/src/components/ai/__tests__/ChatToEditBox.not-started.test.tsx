/**
 * "Edit with words" on an AI board, when the API did not start the request
 * (429s from apps/api/src/ai/ai-call-limits.ts): the box says why in the
 * reader's words, keeps what was typed, and changes nothing.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

const apiFetch = jest.fn();
jest.mock("@/lib/api-client", () => ({
  apiFetch: (...a: unknown[]) => apiFetch(...a),
}));
jest.mock("@/components/ai/AiGenerateButton", () => ({
  getAiStatusSource: () => Promise.resolve("platform"),
}));

import { ChatToEditBox } from "../ChatToEditBox";

const board = {
  id: "z1",
  widgetType: "EXTERNAL_HTML",
  defaultConfig: {
    html: `<!doctype html><html><body>${"x".repeat(300)}</body></html>`,
  },
};

it.each([
  [
    "AI_CALLS_BUSY",
    "Other AI requests are still running for this account, so this one didn’t start. Nothing was used. Try again when one finishes.",
  ],
  [
    "AI_CALLS_TOO_FAST",
    "That is more than 10 AI requests in a minute, so this one didn’t start. Nothing was used. Wait a minute, then try again.",
  ],
])("%s", async (code, words) => {
  apiFetch
    .mockReset()
    .mockRejectedValue(
      Object.assign(new Error("the API’s own words"), { status: 429, code }),
    );
  const onApply = jest.fn();
  render(<ChatToEditBox zones={[board]} onApply={onApply} />);
  const box = await screen.findByLabelText("Describe the change to make");
  fireEvent.change(box, { target: { value: "make it blue" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
  });

  expect(apiFetch).toHaveBeenCalledWith(
    "/templates/refine-designer",
    expect.objectContaining({ method: "POST" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  expect(box).toHaveValue("make it blue");
  expect(onApply).not.toHaveBeenCalled();
});
