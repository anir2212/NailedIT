/**
 * Nail try-on (photo + live AR). All processing happens on-device.
 *
 * For code-splitting, prefer lazy imports in the parent:
 *   const LiveTryOn = lazy(() => import("@/features/vision/LiveTryOn"));
 */
export { default as PhotoTryOn } from "./PhotoTryOn";
export type { TryOnProps } from "./PhotoTryOn";
export { default as LiveTryOn } from "./LiveTryOn";
export type { LiveTryOnProps } from "./LiveTryOn";

export { getCameraSupport, detectInAppBrowser, getOpenInBrowserHelp, classifyCameraError } from "./cameraSupport";
export type { CameraSupport, InAppBrowserName, CameraErrorKind, OpenInBrowserHelp } from "./cameraSupport";
export { getHandLandmarker, closeHandLandmarker, HandLandmarkerLoadError } from "./handLandmarker";
export type { DetectionMode, DetectedHand } from "./handLandmarker";
export { computeNailPlacements, detectHandFacing, extensionRatio } from "./nailGeometry";
export type { NailPlacement, HandNails, HandFacing, LandmarkLike, ImageSize } from "./nailGeometry";
export { traceNailShape, createNailPath } from "./nailShapes";
export { drawNails, drawNail, loadImage, preloadArt, resolveArtFit } from "./renderer2d";
export type { DrawNailsOptions, ArtFit } from "./renderer2d";
export { OneEuroFilter, AngleOneEuroFilter, OneEuroFilter2D, OneEuroFilter3D } from "./oneEuroFilter";
