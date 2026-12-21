import { describe, expect, it, vi } from "vitest";

import { EARLY_BROWSER_GUARD_SCRIPT } from "@/lib/browser-guard";

describe("EARLY_BROWSER_GUARD_SCRIPT", () => {
  it("allows fetch assignment when window.fetch is getter-only and filters extension-only errors", () => {
    const originalFetch = vi.fn();
    const listeners: Record<string, Array<{ fn: (e: unknown) => void; capture: boolean }>> = {};

    const fakeWindow: Record<string, unknown> = {
      addEventListener(type: string, fn: (e: unknown) => void, capture = false) {
        listeners[type] = listeners[type] || [];
        listeners[type].push({ fn, capture });
      },
    };

    Object.defineProperty(fakeWindow, "fetch", {
      configurable: true,
      enumerable: true,
      get() {
        return originalFetch;
      },
    });

    // Confirm getter-only throws in strict mode before guard runs
    expect(() => {
      "use strict";
      (fakeWindow as { fetch: unknown }).fetch = vi.fn();
    }).toThrow();

    // Execute the guard script against fakeWindow & fakeLocation
    const runner = new Function("window", "location", EARLY_BROWSER_GUARD_SCRIPT);
    runner(fakeWindow, { origin: "https://app.example.com" });

    // Original getter still works before assignment
    expect(fakeWindow["fetch"]).toBe(originalFetch);

    // Extension assignment no longer throws TypeError
    const patchedFetch = vi.fn();
    expect(() => {
      "use strict";
      (fakeWindow as { fetch: unknown }).fetch = patchedFetch;
    }).not.toThrow();
    expect(fakeWindow["fetch"]).toBe(patchedFetch);

    // Capture listener suppresses chrome-extension:// errors
    const extHandler = listeners["error"]?.find((l) => l.capture)?.fn;
    expect(extHandler).toBeDefined();

    const extEvent = {
      filename: "chrome-extension://eppiocemhmnlbhjplcgkofciiegomcon/executors/200.js",
      error: new TypeError("Cannot set property fetch of #<Window> which has only a getter"),
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    };
    extHandler?.(extEvent);
    expect(extEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(extEvent.stopImmediatePropagation).toHaveBeenCalledTimes(1);

    // Capture listener does NOT suppress real application errors
    const appEvent = {
      filename: "https://app.example.com/assets/main.js",
      error: new Error("Real app error\n at https://app.example.com/assets/main.js:10:5"),
      preventDefault: vi.fn(),
      stopImmediatePropagation: vi.fn(),
    };
    extHandler?.(appEvent);
    expect(appEvent.preventDefault).not.toHaveBeenCalled();
    expect(appEvent.stopImmediatePropagation).not.toHaveBeenCalled();
  });
});
