// Lazy loader for OpenCV.js (free, open source, ~10 MB). Loaded as a plain
// script only on pages that paint nails, never in the main bundle.
import opencvUrl from "@techstark/opencv-js/dist/opencv.js?url";

// OpenCV.js typings are incomplete, so the binding is loosely typed here only.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let loading: Promise<{ cv: CV }> | null = null;

const waitForRuntime = (cv: CV): Promise<CV> =>
  new Promise((resolve, reject) => {
    if (cv?.Mat) return resolve(cv);

    // Some builds expose `cv` as a thenable that settles when the runtime is
    // ready, but settling it does NOT mean `cv.Mat` exists yet (confirmed in
    // a real browser: it resolves ~700ms in with only Emscripten internals --
    // HEAP8/HEAPU8/preloadedImages -- and `cv.Mat` only becomes a function
    // ~8-9s later). So we drain the thenable (and delete `.then` to avoid
    // infinite thenable resolution once this object itself gets returned),
    // but we never treat its settling as readiness -- only `cv.Mat` existing
    // is readiness. Below, we poll for that real capability.
    if (typeof cv?.then === "function") {
      const settle = cv.then.bind(cv);
      delete (cv as { then?: unknown }).then;
      settle(
        () => {},
        () => {},
      );
    }

    const deadline = Date.now() + 90_000;
    const tryResolve = () => {
      if (cv?.Mat) return resolve(cv);
      if (Date.now() > deadline) return reject(new Error("OpenCV took too long to load."));
      setTimeout(tryResolve, 50);
    };

    // Some builds also still support onRuntimeInitialized; wire it up too,
    // but tryResolve's own capability check is the thing that actually
    // decides readiness, so it is not required for correctness.
    cv.onRuntimeInitialized = () => tryResolve();
    tryResolve();
  });

export const loadOpenCV = (): Promise<{ cv: CV }> => {
  if (!loading) {
    loading = new Promise<{ cv: CV }>((resolve, reject) => {
      const w = window as unknown as { cv?: CV };
      const ready = () =>
        waitForRuntime(w.cv).then(
          (cv) => resolve({ cv }),
          (e) => reject(e),
        );
      if (w.cv) return void ready();
      const script = document.createElement("script");
      script.src = opencvUrl;
      script.async = true;
      script.onload = ready;
      script.onerror = () => reject(new Error("Could not load OpenCV."));
      document.head.appendChild(script);
    });
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
};
