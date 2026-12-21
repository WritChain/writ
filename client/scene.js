// The mark in three dimensions: two ticks that together read as a W, one for whoever wrote a record and one for whoever checked it.
// The landing page and the brand graphics draw it with the same code.
import * as THREE from '/vendor/three.js';

// What the metal reflects: a dark studio with bright strips. The first tick sees white light, the second purple.
// A metal multiplies its colour by what it reflects, and purple times purple leans blue. So the coloured strips sit 24 degrees and the metal
// 6 degrees redder than the page's purple, and the reflections land on it.
const LIGHT = { white: [0x464553, 0xe5e4f0, 0xffffff, 0xeae7ff, 0xf0effb, 0x676575], green: [0x581f73, 0x9a24cb, 0xffffff, 0xc168d7, 0x9613c9, 0x722596] };
export function studio(renderer, { tone = 'green', back = 0x030305, light = 1 } = {}) {
  const s = new THREE.Scene(), [low, main, white, neon, strong, deep] = LIGHT[tone]; s.background = new THREE.Color(back);
  const panel = (color, power, w, h, at) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power * light), side: THREE.DoubleSide })); m.position.set(...at); m.lookAt(0, 0, 0); s.add(m); };
  const strip = (deg, color, power, w, h = 14, y = 0, d = 10) => { const a = (deg * Math.PI) / 180; panel(color, power, w, h, [Math.sin(a) * d, y, Math.cos(a) * d]); };
  panel(white, 9, 9, 2.6, [0, 9, 3]); panel(0xeceaff, 3.2, 12, 1.4, [0, -9, 3]);                                       // above and below
  strip(-14, low, 1.1, 2.2); strip(-34, main, 2.2, 1.5); strip(-50, white, 3.2, 0.9); strip(-66, neon, 2.2, 2.2); strip(-88, strong, 6, 2.4, 12, 1); strip(-112, white, 4, 0.8); strip(-132, deep, 2, 3);      // the side the faces look at
  strip(22, low, 0.9, 2.6); strip(58, white, 2.4, 0.8); strip(100, neon, 6, 2, 9, -2); strip(146, white, 5, 1.1, 7, 4); strip(180, main, 2.2, 8, 3, 3);
  const gen = new THREE.PMREMGenerator(renderer), t = gen.fromScene(s, 0.025).texture; gen.dispose(); return t;
}
export const steel = (envMap = null) => new THREE.MeshPhysicalMaterial({ color: 0xe1dfec, metalness: 1, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, envMap, envMapIntensity: 0.95 });
export const green = (envMap = null) => new THREE.MeshPhysicalMaterial({ color: 0x752eda, metalness: 1, roughness: 0.13, clearcoat: 1, clearcoatRoughness: 0.04, envMap, envMapIntensity: 1.7 });

// A tick as one solid piece: the outline of a bent bar with round ends, pulled into depth, with a deep soft edge.
export function tick({ short = 1.75, long = 3.75, r = 0.16, left = 124, right = 61, depth = 0.5, edge = 0.35, fine = 18 } = {}) {
  const rad = (d) => (d * Math.PI) / 180, a = rad(left), b = rad(right), p = (o, ang, d) => [o[0] + Math.cos(ang) * d, o[1] + Math.sin(ang) * d], V = [0, 0], E1 = p(V, a, short), E2 = p(V, b, long), q = Math.PI / 2, s = new THREE.Shape();
  const inner = p(V, (a + b) / 2, r / Math.sin((a - b) / 2)); s.moveTo(...p(E1, a + q, r)); s.lineTo(...p(V, a + q, r)); s.absarc(V[0], V[1], r, a + q, b - q + 2 * Math.PI, false); s.lineTo(...p(E2, b - q, r)); s.absarc(E2[0], E2[1], r, b - q, b + q, false); s.lineTo(...inner); s.lineTo(...p(E1, a - q, r)); s.absarc(E1[0], E1[1], r, a - q, a + q, false);
  return smooth(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelSegments: fine, curveSegments: fine * 3 }));
}
// three.js gives every facet its own normal; chrome shows that. Facets that meet at a shallow angle share one here, real corners
// stay sharp, and where the round edge runs into the flat front it starts out flat.
function smooth(geo, limit = 0.7) {
  const pos = geo.attributes.position, n = pos.count, N = new Float32Array(n * 3), tri = new Float32Array(n), at = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), face = [], key = (i) => `${Math.round(pos.getX(i) * 2e3)},${Math.round(pos.getY(i) * 2e3)},${Math.round(pos.getZ(i) * 2e3)}`;
  for (let i = 0; i < n; i += 3) { a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1).sub(a); c.fromBufferAttribute(pos, i + 2).sub(a); const f = new THREE.Vector3().crossVectors(b, c), size = f.length(); f.normalize(); face.push([f, size]); for (let k = 0; k < 3; k++) { const h = key(i + k); if (!at.has(h)) at.set(h, []); at.get(h).push(i / 3); tri[i + k] = i / 3; } }
  for (let i = 0; i < n; i++) { const own = face[tri[i]][0], sum = new THREE.Vector3(); let flat = null; for (const t of at.get(key(i))) { const [f, size] = face[t]; if (f.dot(own) <= limit) continue; if (Math.abs(f.z) > 0.99999) flat = f; sum.addScaledVector(f, size); } if (flat) sum.copy(flat); sum.normalize(); N.set([sum.x, sum.y, sum.z], i * 3); }
  geo.attributes.normal.array.set(N); geo.attributes.normal.needsUpdate = true; return geo;
}
export function mark({ first = steel(), second = green(), gap = 2.02, step = 0.62, shape } = {}) {
  const g = new THREE.Group(), geo = tick(shape), one = new THREE.Mesh(geo, first), two = new THREE.Mesh(geo, second); one.position.set(-gap / 2, 0, -step / 2); two.position.set(gap / 2, 0, step / 2);
  const inside = new THREE.Group(); inside.add(one, two); inside.position.set(-0.42, -1.5, -0.25); g.add(inside); g.userData = { one, two }; return g;
}
export { THREE };
