// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { createPreviewBridge } from "../../src/core.ts";

const disposers: (() => void)[] = [];
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const setupPeer = (debug = false) => {
  // jsdom has no layout; browser scenarios exercise real visibility and scrolling.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue(
    Object.assign([new DOMRect()], { item: () => null }),
  );
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const parent = Object.assign(frame.contentWindow!, { postMessage: vi.fn() });
  vi.spyOn(window, "parent", "get").mockReturnValue(parent);
  document.body.insertAdjacentHTML(
    "beforeend",
    '<p data-payload-block="one" data-payload-block-type="text">Hello</p>',
  );
  const dispose = createPreviewBridge({ serverURL: "https://admin.example", debug });
  disposers.push(dispose);
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the default source is this test peer
  const message = (data: unknown, origin = "https://admin.example", source: Window = parent) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin, source: source }));
  return { parent, dispose, message, element: document.querySelector("p")! };
};

test("iframe interaction stays inactive until an origin/source-validated ready request", () => {
  const { parent, element, message } = setupPeer();
  expect(parent.postMessage).toHaveBeenCalledWith(
    { type: "@codlume/payload-live-preview", event: "ready" },
    "https://admin.example",
  );
  element.click();
  expect(parent.postMessage).toHaveBeenCalledTimes(1);
  message({ type: "@codlume/payload-live-preview", event: "ready" });
  element.click();
  expect(parent.postMessage.mock.calls.slice(1)).toEqual([
    [{ type: "@codlume/payload-live-preview", event: "ready", ack: true }, "https://admin.example"],
    [
      { type: "@codlume/payload-live-preview", event: "locate", ids: ["one"] },
      "https://admin.example",
    ],
  ]);
});

const ready = { type: "@codlume/payload-live-preview", event: "ready" };

test("invalid plugin messages and unrelated native traffic never activate linking", () => {
  const log = vi.spyOn(console, "debug");
  const { parent, message, element } = setupPeer();
  message(ready, "https://attacker.example");
  message(ready, "https://admin.example", window);
  message({ ...ready, ack: false });
  message({ ...ready, event: "locate", ids: [1] });
  message({ ...ready, event: "locate", ids: ["one"] });
  message({ type: "payload-live-preview", event: "ready" });
  element.click();
  expect(parent.postMessage.mock.calls).toEqual([[ready, "https://admin.example"]]);
  expect(document.documentElement.hasAttribute("data-payload-linking")).toBe(false);
  expect(log).not.toHaveBeenCalled();
});

test("requests always get one acknowledgement and acknowledgements never get replies", () => {
  const { parent, message } = setupPeer();
  message(ready);
  message(ready);
  message({ ...ready, ack: true });
  expect(parent.postMessage.mock.calls).toEqual([
    [ready, "https://admin.example"],
    [{ ...ready, ack: true }, "https://admin.example"],
    [{ ...ready, ack: true }, "https://admin.example"],
  ]);
});

test("an acknowledgement alone connects and nested registrations share final cleanup", () => {
  const { parent, message, element, dispose } = setupPeer();
  const second = createPreviewBridge({ serverURL: "https://admin.example" });
  disposers.push(second);
  message({ ...ready, ack: true });
  dispose();
  element.click();
  expect(parent.postMessage.mock.calls.at(-1)).toEqual([
    { ...ready, event: "locate", ids: ["one"] },
    "https://admin.example",
  ]);
  second();
  expect(document.documentElement.hasAttribute("data-payload-linking")).toBe(false);
  expect(document.head.querySelector("style")).toBeNull();
  parent.postMessage.mockClear();
  element.click();
  message(ready);
  expect(parent.postMessage).not.toHaveBeenCalled();
});

test("diagnostics omit native messages and rejected payload contents", () => {
  const log = vi.spyOn(console, "debug");
  const { message } = setupPeer(true);
  message({ type: "payload-live-preview", secret: "document content" });
  message({ ...ready, ack: false, content: "private data" });
  message(ready);
  message({ ...ready, event: "locate", ids: ["absent"] });
  expect(log.mock.calls).toEqual([
    ["[@codlume/payload-live-preview:preview] rejected plugin message: malformed payload"],
    ["[@codlume/payload-live-preview:preview] connected"],
    ["[@codlume/payload-live-preview:preview] received locate", ["absent"]],
    ["[@codlume/payload-live-preview:preview] missing target", ["absent"]],
  ]);
});

test("standalone pages never send a handshake or install styles", () => {
  const post = vi.spyOn(window, "postMessage");
  disposers.push(createPreviewBridge({ serverURL: "https://admin.example" }));
  expect(post).not.toHaveBeenCalled();
  expect(document.documentElement.hasAttribute("data-payload-linking")).toBe(false);
});

test("a newer locate replaces the pending rendering request", async () => {
  vi.useFakeTimers();
  const { message } = setupPeer();
  message(ready);
  message({ ...ready, event: "locate", ids: ["old"] });
  message({ ...ready, event: "locate", ids: ["new"] });
  document.body.insertAdjacentHTML(
    "beforeend",
    '<p data-payload-block="old">Old</p><p data-payload-block="new">New</p>',
  );
  await Promise.resolve();
  expect(
    document
      .querySelector('[data-payload-block="new"]')
      ?.hasAttribute("data-payload-block-highlight"),
  ).toBe(true);
  expect(
    document
      .querySelector('[data-payload-block="old"]')
      ?.hasAttribute("data-payload-block-highlight"),
  ).toBe(false);
});

test("a renewed Admin handshake cancels pending preview locates before new locale markers render", async () => {
  vi.useFakeTimers();
  const { message, parent } = setupPeer();
  message(ready);
  message({ ...ready, event: "locate", ids: ["translated"] });
  message(ready);
  document.body.insertAdjacentHTML(
    "beforeend",
    '<p data-payload-block="translated">Translated</p>',
  );
  await Promise.resolve();
  const translated = document.querySelector<HTMLElement>('[data-payload-block="translated"]')!;
  expect(translated.hasAttribute("data-payload-block-highlight")).toBe(false);
  parent.postMessage.mockClear();
  translated.click();
  expect(parent.postMessage.mock.calls).toEqual([
    [{ ...ready, event: "locate", ids: ["translated"] }, "https://admin.example"],
  ]);
  message({ ...ready, event: "locate", ids: ["translated"] });
  expect(translated.hasAttribute("data-payload-block-highlight")).toBe(true);
});

// jsdom has no layout or scrolling, so the block reports a place under the viewport and the scroll calls are spies.
const setupScroll = () => {
  document.body.insertAdjacentHTML("beforeend", '<p data-payload-block="below">Below</p>');
  const below = document.querySelector<HTMLElement>('[data-payload-block="below"]')!;
  vi.spyOn(below, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 5000, 100, 100));
  below.scrollIntoView = vi.fn();
  return { below, scrollTo: vi.spyOn(window, "scrollTo").mockReturnValue() };
};
// A scroll to the current position is how a page aborts its own smooth scroll.
const stopped = [[{ left: 0, top: 0, behavior: "instant" }]];

const pick = (id: string) => ({ ...ready, event: "locate", ids: [id] });
const highlighted = (id: string) =>
  !!document
    .querySelector(`[data-payload-block="${id}"]`)
    ?.hasAttribute("data-payload-block-highlight");
type Peer = ReturnType<typeof setupPeer>;

// Each starts an Admin pick that is still in flight, and returns what that pick still did afterwards.
const earlierPicks: [string, (peer: Peer) => () => Promise<string[]>][] = [
  [
    "find",
    ({ message }) => {
      message(pick("late"));
      return async () => {
        document.body.insertAdjacentHTML("beforeend", '<p data-payload-block="late">Late</p>');
        await vi.advanceTimersByTimeAsync(0);
        return highlighted("late") ? ["highlighted the block once it rendered"] : [];
      };
    },
  ],
  [
    "scroll",
    ({ message }) => {
      const { scrollTo } = setupScroll();
      message(pick("below"));
      return async () => {
        const leaks = scrollTo.mock.calls.length ? [] : ["kept scrolling to the block"];
        await vi.advanceTimersByTimeAsync(700);
        return highlighted("below") ? [...leaks, "highlighted the block after scrolling"] : leaks;
      };
    },
  ],
  [
    "highlight",
    ({ message }) => {
      document.body.insertAdjacentHTML("beforeend", '<p data-payload-block="shown">Shown</p>');
      message(pick("shown"));
      return async () => (highlighted("shown") ? ["left the block highlighted"] : []);
    },
  ],
];
const intents: [string, (peer: Peer) => void][] = [
  ["a preview click", ({ element }) => element.click()],
  ["a renewed Admin handshake", ({ message }) => message(ready)],
  ["a newer Admin pick", ({ message }) => message(pick("absent"))],
  ["disposal", ({ dispose }) => dispose()],
];

test.each(earlierPicks)("with no new intent, an Admin pick completes its %s", async (_, start) => {
  vi.useFakeTimers();
  const peer = setupPeer();
  peer.message(ready);
  const leaks = start(peer);
  expect(await leaks()).not.toEqual([]);
});

test.each(
  intents.flatMap(([intent, apply]) =>
    earlierPicks.map(([work, start]) => ({ intent, apply, work, start })),
  ),
)("$intent cancels the $work of an earlier Admin pick", async ({ intent, apply, work, start }) => {
  vi.useFakeTimers();
  const peer = setupPeer();
  peer.message(ready);
  const leaks = start(peer);
  apply(peer);
  expect(
    await leaks(),
    `${intent} did not cancel the ${work} of an earlier Admin pick. Every intent must pass through connect(), which cancels pending work first.`,
  ).toEqual([]);
});

test("a preview click stops a scroll that outlasts the highlight wait, but not one that ended", async () => {
  vi.useFakeTimers();
  const { message, element } = setupPeer();
  const { below, scrollTo } = setupScroll();
  message(ready);
  message({ ...ready, event: "locate", ids: ["below"] });
  await vi.advanceTimersByTimeAsync(700);
  expect(below.hasAttribute("data-payload-block-highlight")).toBe(true);
  element.click();
  expect(scrollTo.mock.calls).toEqual(stopped);
  message({ ...ready, event: "locate", ids: ["below"] });
  document.dispatchEvent(new Event("scrollend"));
  expect(below.hasAttribute("data-payload-block-highlight")).toBe(true);
  element.click();
  expect(scrollTo.mock.calls).toEqual(stopped);
});

test("missing targets expire after two seconds instead of locating a later rendering", async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, "debug");
  const { message } = setupPeer(true);
  message(ready);
  message({ ...ready, event: "locate", ids: ["late"] });
  await vi.advanceTimersByTimeAsync(2000);
  expect(log).toHaveBeenCalledWith("[@codlume/payload-live-preview:preview] target timeout", [
    "late",
  ]);
  document.body.insertAdjacentHTML("beforeend", '<p data-payload-block="late">Late</p>');
  await Promise.resolve();
  expect(
    document
      .querySelector('[data-payload-block="late"]')
      ?.hasAttribute("data-payload-block-highlight"),
  ).toBe(false);
});

test("hidden inner markers fall back to an enclosing block", () => {
  const { message, element } = setupPeer();
  element.innerHTML = '<span data-payload-block="inner" style="visibility:hidden">Inner</span>';
  message(ready);
  message({ ...ready, event: "locate", ids: ["inner", "one"] });
  expect(element.hasAttribute("data-payload-block-highlight")).toBe(true);
});

test("clicks send block ids in innermost-first order", () => {
  const { message, parent, element } = setupPeer();
  element.innerHTML = '<span data-payload-block="inner">Inner</span>';
  message(ready);
  element.querySelector("span")!.click();
  expect(parent.postMessage).toHaveBeenLastCalledWith(
    { ...ready, event: "locate", ids: ["inner", "one"] },
    "https://admin.example",
  );
});

test("hover and repeated highlights restore inline positioning only after both treatments finish", async () => {
  vi.useFakeTimers();
  const { message, element, dispose } = setupPeer();
  element.style.setProperty("position", "static", "important");
  element.innerHTML = '<span data-payload-block="inner" style="position:static">Inner</span>';
  const inner = element.querySelector("span")!;
  message(ready);
  inner.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  expect(inner.hasAttribute("data-payload-block-hover")).toBe(true);
  expect(element.hasAttribute("data-payload-block-hover")).toBe(false);
  message({ ...ready, event: "locate", ids: ["inner", "one"] });
  await vi.advanceTimersByTimeAsync(1100);
  message({ ...ready, event: "locate", ids: ["inner", "one"] });
  await vi.advanceTimersByTimeAsync(100);
  expect(inner.hasAttribute("data-payload-block-highlight")).toBe(true);
  await vi.advanceTimersByTimeAsync(1100);
  expect(inner.hasAttribute("data-payload-block-highlight")).toBe(false);
  expect(inner.style.position).toBe("relative");
  element.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  expect(inner.style.position).toBe("static");
  expect(element.style.position).toBe("relative");
  message({ ...ready, event: "locate", ids: ["one"] });
  document.body.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  expect(element.style.position).toBe("relative");
  dispose();
  expect(element.style.position).toBe("static");
  expect(element.style.getPropertyPriority("position")).toBe("important");
  expect(
    document.querySelector("[data-payload-block-hover], [data-payload-block-highlight]"),
  ).toBeNull();
});

test("final disposal and remount start a fresh handshake without replay or duplicate locates", async () => {
  vi.useFakeTimers();
  const { parent, message, element, dispose } = setupPeer();
  message(ready);
  message({ ...ready, event: "locate", ids: ["late"] });
  dispose();
  dispose();
  parent.postMessage.mockClear();
  const remount = createPreviewBridge({ serverURL: "https://admin.example" });
  disposers.push(remount);
  const nested = createPreviewBridge({ serverURL: "https://admin.example" });
  disposers.push(nested);
  expect(parent.postMessage.mock.calls).toEqual([[ready, "https://admin.example"]]);
  message({ ...ready, event: "locate", ids: ["one"] });
  element.click();
  message({ ...ready, ack: true });
  expect(element.hasAttribute("data-payload-block-highlight")).toBe(false);
  document.body.insertAdjacentHTML("beforeend", '<p data-payload-block="late">Late</p>');
  await vi.advanceTimersByTimeAsync(2000);
  expect(document.querySelector("[data-payload-block-highlight]")).toBeNull();
  parent.postMessage.mockClear();
  element.click();
  expect(parent.postMessage.mock.calls).toEqual([
    [{ ...ready, event: "locate", ids: ["one"] }, "https://admin.example"],
  ]);
  remount();
  nested();
  expect(vi.getTimerCount()).toBe(0);
  expect(document.head.querySelector("style")).toBeNull();
});

test("simultaneous startup and independent Admin restart acknowledge without duplicating interactions", () => {
  const { parent, message, element } = setupPeer();
  message(ready);
  message({ ...ready, ack: true });
  // A restarted Admin requests readiness from the still-connected frontend.
  message(ready);
  message({ ...ready, ack: true });
  expect(parent.postMessage.mock.calls).toEqual([
    [ready, "https://admin.example"],
    [{ ...ready, ack: true }, "https://admin.example"],
    [{ ...ready, ack: true }, "https://admin.example"],
  ]);
  parent.postMessage.mockClear();
  element.click();
  expect(parent.postMessage.mock.calls).toEqual([
    [{ ...ready, event: "locate", ids: ["one"] }, "https://admin.example"],
  ]);
  expect(document.head.querySelectorAll("style")).toHaveLength(1);
});
