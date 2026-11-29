import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const tracker = vi.hoisted(() => ({
  sphereCount: 0,
  ringCount: 0,
  disposedGeometries: [],
  renderers: [],
  vector3Count: 0,
}));

vi.mock('three', async () => {
  const actual = await vi.importActual('three');

  class TrackedSphereGeometry extends actual.SphereGeometry {
    constructor(...args) {
      super(...args);
      tracker.sphereCount += 1;
      const origDispose = super.dispose.bind(this);
      this.dispose = vi.fn(() => {
        tracker.disposedGeometries.push(this);
        origDispose();
      });
    }
  }

  class TrackedRingGeometry extends actual.RingGeometry {
    constructor(...args) {
      super(...args);
      tracker.ringCount += 1;
      const origDispose = super.dispose.bind(this);
      this.dispose = vi.fn(() => {
        tracker.disposedGeometries.push(this);
        origDispose();
      });
    }
  }

  class TrackedVector3 extends actual.Vector3 {
    constructor(...args) {
      super(...args);
      tracker.vector3Count += 1;
    }
  }

  class MockWebGLRenderer {
    constructor() {
      this.domElement = document.createElement('canvas');
      this.setSize = vi.fn();
      this.setPixelRatio = vi.fn();
      this.render = vi.fn();
      this.dispose = vi.fn();
      tracker.renderers.push(this);
    }
  }

  return {
    ...actual,
    SphereGeometry: TrackedSphereGeometry,
    RingGeometry: TrackedRingGeometry,
    Vector3: TrackedVector3,
    WebGLRenderer: MockWebGLRenderer,
  };
});

import { mountGlobeScene } from '../src/components/GlobeScene.js';

const SAMPLE_STATIONS = [
  { name: 'Mumbai', lat: 19.0657, lon: 72.8687, aqi: 168, color: 0xf2994a },
  { name: 'Pune', lat: 18.5308, lon: 73.8475, aqi: 96, color: 0xf2c94c },
  { name: 'Delhi', lat: 28.6469, lon: 77.316, aqi: 337, color: 0x9b51e0 },
  { name: 'Tokyo', lat: 35.6895, lon: 139.6917, aqi: 42, color: 0xb9ed73 },
];

describe('GlobeScene Three.js resource reuse, reduced motion, and disposal', () => {
  let origGetContext;
  let origMatchMedia;
  let origWebGLCtx;
  let origRaf;
  let origCancelRaf;

  const canvasProto = Object.getPrototypeOf(document.createElement('canvas'));

  beforeEach(() => {
    tracker.sphereCount = 0;
    tracker.ringCount = 0;
    tracker.disposedGeometries = [];
    tracker.renderers = [];
    tracker.vector3Count = 0;

    origGetContext = canvasProto.getContext;
    origMatchMedia = window.matchMedia;
    origWebGLCtx = window.WebGLRenderingContext;
    origRaf = globalThis.requestAnimationFrame;
    origCancelRaf = globalThis.cancelAnimationFrame;

    canvasProto.getContext = vi.fn(() => ({}));
    window.WebGLRenderingContext = function WebGLRenderingContext() {};
    window.matchMedia = vi.fn(() => ({ matches: false }));
  });

  afterEach(() => {
    canvasProto.getContext = origGetContext;
    window.matchMedia = origMatchMedia;
    window.WebGLRenderingContext = origWebGLCtx;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('reuses shared station pin/ring geometries, removes only canvas, cancels RAF, and makes cleanup idempotent', () => {
    const queuedCallbacks = [];
    globalThis.requestAnimationFrame = vi.fn((cb) => {
      queuedCallbacks.push(cb);
      return queuedCallbacks.length;
    });
    const cancelSpy = vi.fn();
    globalThis.cancelAnimationFrame = cancelSpy;

    const container = document.createElement('div');
    document.body.appendChild(container);

    const cleanup = mountGlobeScene(container, SAMPLE_STATIONS);
    const renderer = tracker.renderers[0];

    // Add an unrelated sibling after mount to confirm cleanup only removes the canvas
    const sibling = document.createElement('span');
    sibling.textContent = 'Observatory Overlay';
    container.appendChild(sibling);

    // 3 base spheres (globe, wire, atmos) + 1 shared pin sphere for all 4 stations; 1 shared ring
    expect(tracker.sphereCount).toBe(4);
    expect(tracker.ringCount).toBe(1);
    expect(container.querySelector('canvas')).toBe(renderer.domElement);

    // Steady-state animation frames must not allocate new Vector3 instances per tick
    const vectorsAfterMount = tracker.vector3Count;
    queuedCallbacks[queuedCallbacks.length - 1]();
    queuedCallbacks[queuedCallbacks.length - 1]();
    expect(tracker.vector3Count).toBe(vectorsAfterMount);

    const rendersBeforeCleanup = renderer.render.mock.calls.length;
    cleanup();

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(container.contains(renderer.domElement)).toBe(false);
    expect(container.contains(sibling)).toBe(true);

    // Every unique geometry is disposed cleanly
    const uniqueDisposed = new Set(tracker.disposedGeometries);
    expect(uniqueDisposed.size).toBe(tracker.disposedGeometries.length);

    // Repeating cleanup stays strictly idempotent
    cleanup();
    cleanup();
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Event/RAF callbacks after disposal must not render onto disposed resources
    container.dispatchEvent(Object.assign(new Event('mousedown'), { clientX: 10, clientY: 10 }));
    window.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 30, clientY: 20 }));
    window.dispatchEvent(new Event('resize'));
    cleanup.setMode('aerosol');
    cleanup.focusCoords(10, 20);
    queuedCallbacks[queuedCallbacks.length - 1]();
    expect(renderer.render.mock.calls.length).toBe(rendersBeforeCleanup);
  });

  it('skips continuous RAF in prefers-reduced-motion while still rendering drag, resize, mode, and focus interactions', () => {
    window.matchMedia = vi.fn(() => ({ matches: true }));
    const rafSpy = vi.fn();
    globalThis.requestAnimationFrame = rafSpy;

    const container = document.createElement('div');
    document.body.appendChild(container);

    const cleanup = mountGlobeScene(container, SAMPLE_STATIONS);
    const renderer = tracker.renderers[0];

    expect(rafSpy).not.toHaveBeenCalled();
    expect(renderer.render).toHaveBeenCalledTimes(1);

    cleanup.setMode('nodes');
    expect(renderer.render).toHaveBeenCalledTimes(2);

    container.dispatchEvent(Object.assign(new Event('mousedown'), { clientX: 20, clientY: 20 }));
    window.dispatchEvent(Object.assign(new Event('mousemove'), { clientX: 40, clientY: 30 }));
    window.dispatchEvent(new Event('mouseup'));
    expect(renderer.render).toHaveBeenCalledTimes(3);

    window.dispatchEvent(new Event('resize'));
    expect(renderer.render).toHaveBeenCalledTimes(4);

    cleanup.focusCoords(28.6469, 77.316);
    expect(renderer.render).toHaveBeenCalledTimes(5);
    expect(rafSpy).not.toHaveBeenCalled();

    cleanup();
  });
});
