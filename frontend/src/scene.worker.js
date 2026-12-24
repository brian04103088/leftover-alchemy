import { renderFrame } from "./renderer.js";

// The main thread transfers no DOM nodes, making remounts safe under React
// strict mode. At most one bitmap is in flight.
const canvas = new OffscreenCanvas(1, 1);
self.onmessage = ({ data }) => {
  const start = performance.now();
  renderFrame(canvas, data);
  const bitmap = canvas.transferToImageBitmap();
  self.postMessage({ bitmap, version: data.version, ms: performance.now() - start }, [bitmap]);
};
