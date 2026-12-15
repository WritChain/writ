// The mark in three dimensions, small, for pages that have a calm corner for it. Falls back to the flat mark without WebGL.
import { put, MARK } from '/common.js';

export async function stage(canvas, { scale = 1, yaw = -0.56, sway = 0.34, distance = 11, speed = 0.4 } = {}) {
  try {
    const { THREE, studio, mark, steel, green } = await import('/scene.js'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); r.setPixelRatio(Math.min(2, devicePixelRatio)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 0.1, 100), m = mark({ first: steel(studio(r, { tone: 'white' })), second: green(studio(r)) }); m.scale.setScalar(scale); scene.add(m); cam.position.z = distance;
    const fit = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }; fit(); addEventListener('resize', fit); let seen = true; new IntersectionObserver((e) => { seen = e[0].isIntersecting; }).observe(canvas);
    const t0 = performance.now(); requestAnimationFrame(function frame(now) { if (!canvas.isConnected) { r.dispose(); return; } const t = still ? 0 : (now - t0) / 1000; if (seen) { m.rotation.set(0.12 + Math.sin(t * speed * 1.3) * 0.06, yaw + Math.sin(t * speed) * sway, Math.sin(t * speed * 0.9) * 0.03); m.position.y = Math.sin(t * speed * 2) * 0.1; r.render(scene, cam); } window.__ready = true; requestAnimationFrame(frame); });
  } catch (e) { console.warn('no 3D here: ' + e.message); const d = document.createElement('div'); d.style.cssText = 'display:grid;place-items:center;height:100%'; put(d, MARK(150)); canvas.replaceWith(d); window.__flat = true; }
}
