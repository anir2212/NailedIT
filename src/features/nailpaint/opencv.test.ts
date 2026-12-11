import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Regression guard for a real bug found by probing a live browser: some
// @techstark/opencv-js builds expose `window.cv` as a thenable that settles
// almost immediately -- well before `cv.Mat` exists (measured ~700ms to
// settle vs. ~8-9s until `cv.Mat` is a function). The old code treated the
// thenable settling as "ready" and resolved `loadOpenCV()` right away, so
// any caller doing `new cv.Mat(...)` threw. These tests prove the promise
// now waits for the real capability (`cv.Mat`) instead of that signal,
// without needing a real OpenCV runtime.

type FakeCv = {
  HEAP8: Uint8Array;
  Mat?: () => void;
  then?: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => void;
  onRuntimeInitialized?: () => void;
};

describe("loadOpenCV readiness", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    delete (window as unknown as { cv?: unknown }).cv;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not resolve just because a thenable settles -- only once cv.Mat exists", async () => {
    const fakeCv: FakeCv = {
      HEAP8: new Uint8Array(0),
      then(resolve) {
        // Mimic an emscripten-style module object that settles almost
        // immediately, well before `Mat` exists.
        setTimeout(() => resolve(fakeCv), 0);
      },
    };
    (window as unknown as { cv: FakeCv }).cv = fakeCv;

    const { loadOpenCV } = await import("./opencv");
    let resolved = false;
    let resolvedMatType: string | undefined;
    void loadOpenCV().then(({ cv }) => {
      resolved = true;
      resolvedMatType = typeof cv.Mat;
    });

    // Let the thenable settle.
    await vi.advanceTimersByTimeAsync(10);
    expect(resolved).toBe(false);

    // Still not ready a while later -- the runtime hasn't actually
    // finished initialising (Mat still absent).
    await vi.advanceTimersByTimeAsync(500);
    expect(resolved).toBe(false);

    // The runtime actually finishes: Mat appears.
    fakeCv.Mat = function Mat() {};
    await vi.advanceTimersByTimeAsync(60); // one 50ms poll tick

    expect(resolved).toBe(true);
    expect(resolvedMatType).toBe("function");
  });

  it("resolves immediately if cv.Mat already exists (no thenable involved)", async () => {
    const fakeCv: FakeCv = { HEAP8: new Uint8Array(0), Mat: function Mat() {} };
    (window as unknown as { cv: FakeCv }).cv = fakeCv;

    const { loadOpenCV } = await import("./opencv");
    const { cv } = await loadOpenCV();
    expect(typeof cv.Mat).toBe("function");
  });

  it(
    "still rejects with the timeout message if Mat never appears",
    async () => {
      const fakeCv: FakeCv = { HEAP8: new Uint8Array(0) };
      (window as unknown as { cv: FakeCv }).cv = fakeCv;

      const { loadOpenCV } = await import("./opencv");
      let outcome: { status: "resolved" | "rejected"; message?: string } | null = null;
      void loadOpenCV().then(
        () => (outcome = { status: "resolved" }),
        (e: Error) => (outcome = { status: "rejected", message: e.message }),
      );

      // Advance in chunks rather than one huge jump: a single
      // advanceTimersByTimeAsync() spanning ~1800 fifty-ms polling ticks is
      // extremely slow in this vitest version, while the same total advance
      // done in chunks is fast (verified directly) -- so this loop is a
      // performance workaround, not a behaviour change.
      for (let i = 0; i < 20 && !outcome; i++) {
        await vi.advanceTimersByTimeAsync(5_000);
      }

      expect(outcome).toEqual({
        status: "rejected",
        message: "OpenCV took too long to load.",
      });
    },
    20_000,
  );
});
