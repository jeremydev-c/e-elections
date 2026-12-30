import * as THREE from "three";
import {
  N, clamp, collarColor, hangCurtain, makeCollar, makeCurtain, makeKenya, makePrint,
  type ColorKey,
} from "./shapes";

/**
 * The home page scene: one string of 1,500 beads, drawn over five full-screen chapters
 * (black, white, red, white, green: the flag). Scrolling to a chapter sends the beads to its shape.
 * Text and buttons are ordinary HTML; this file only draws and reports what is happening.
 */

export type ScanState = "idle" | "reading" | "match";
export type BeadEvents = {
  /** 0 to 4 while a chapter is on screen, 5 once the reader is past the flag. */
  onChapter: (k: number) => void;
  onScan: (s: ScanState) => void;
  onBroken: (broken: boolean) => void;
};
export type BeadStage = {
  layout: () => void;
  scan: () => void;
  /** Pull one bead out, or thread the string again. */
  pull: () => void;
  goTo: (k: number) => void;
  destroy: () => void;
};

const { PI, sin, cos, min, max, abs, floor, round, exp, random, hypot } = Math;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (x: number) => {
  const t = clamp(x);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};
const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3;
/** A steady "random" number for a bead, the same every time. */
const noise = (i: number) => {
  const x = sin(i * 127.1 + 3.7) * 43758.5453;
  return x - floor(x);
};

const CAM = 30;
const COLORS: Record<ColorKey, string> = { k: "#161616", w: "#ffffff", r: "#d8101f", g: "#07894d", y: "#ffb71a" };
const COLLAR_COLORS: Record<number, [ColorKey, ColorKey, ColorKey]> = { 0: ["w", "r", "g"], 2: ["w", "k", "g"] };
const SHADOW = [0, 0.24, 0.42, 0.22, 0.42];

export function createBeadStage(root: HTMLElement, holder: HTMLElement, events: BeadEvents): BeadStage {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const live = calm ? 0 : 1;
  const sections = [...root.querySelectorAll<HTMLElement>("section")];
  const texts = sections.map((s) => s.querySelector<HTMLElement>(".fl-text")!);
  const heads = sections.map((s) => s.querySelector<HTMLElement>("h1, h2")!);
  const labels = [...root.querySelectorAll<HTMLElement>(".fl-label")];
  const rod = root.querySelector<HTMLElement>(".fl-rod")!;

  const canvas = document.createElement("canvas");
  holder.appendChild(canvas);
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch {
    // No 3D graphics here: the words, links and numbers still work without the beads.
  }

  const collar = makeCollar();
  const print = makePrint();
  const curtain = makeCurtain();
  const kenya = makeKenya();
  const shapes = [collar, print, collar, curtain, kenya] as const;
  const color = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, new THREE.Color(v)])) as Record<ColorKey, THREE.Color>;

  /* ---- Scene ------------------------------------------------------------------------------- */
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera((2 * Math.atan(5 / CAM) * 180) / PI, 1, 1, 80);
  if (renderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(0, 0);
    // A small photo studio for the reflections: soft boxes around a grey room.
    const studio = new THREE.Scene();
    studio.background = new THREE.Color(0x6d6d6d);
    const boxes: [number, number, number, number, number, number, number][] = [
      [-7, 11, 9, 8, 0.4, 7, 11], [12, 3, 6, 0.4, 9, 5, 4.5], [0, -11, 6, 12, 0.4, 5, 1.4], [0, 0, 16, 3, 3, 0.4, 3],
    ];
    for (const [x, y, z, w, h, d, power] of boxes) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(power) }));
      m.position.set(x, y, z);
      studio.add(m);
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(studio, 0.025).texture;
    pmrem.dispose();
  }
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(-6, 9, 15);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 4.5;
  sun.shadow.bias = -0.0008;
  const rim = new THREE.DirectionalLight(0xffe2bd, 0);
  rim.position.set(3, 7, -13);
  const wallMaterial = new THREE.ShadowMaterial({ color: 0, opacity: 0, depthWrite: false });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(80, 60), wallMaterial);
  wall.receiveShadow = true;
  const beadShape = new THREE.TorusGeometry(0.298, 0.205, 8, 15).scale(1, 1, 1.68);
  const beads = new THREE.InstancedMesh(beadShape, new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0, envMapIntensity: 0.95 }), N);
  beads.receiveShadow = true;
  beads.frustumCulled = false;
  // Plain stand-in beads cast the shadows, which halves the drawing work.
  const casters = new THREE.InstancedMesh(
    new THREE.TorusGeometry(0.298, 0.205, 4, 8).scale(1, 1, 1.68),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
    N,
  );
  casters.instanceMatrix = beads.instanceMatrix;
  casters.castShadow = true;
  casters.frustumCulled = false;
  scene.add(sun, rim, wall, beads, casters);

  /* ---- Layout: where each shape sits, measured from the real text ---------------------------- */
  let [W, H, U] = [1, 1, 1]; // stage size in pixels; U is pixels per scene unit (10 units tall)
  let wide = true;
  let quality = 2;
  const place = shapes.map(() => ({ x: 0, y: 0, s: 1, tilt: 0, cone: 0 }));

  function layout() {
    W = root.clientWidth;
    H = sections[0].clientHeight;
    U = H / 10;
    wide = W / H > 1;
    if (renderer) {
      renderer.setPixelRatio(min(devicePixelRatio || 1, quality));
      renderer.setSize(W, H, false);
    }
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const vw = (10 * W) / H;
    const reach = max(7.5, vw / 2 + 1);
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: 8.5, bottom: -9, near: 1, far: 44 });
    sun.shadow.camera.updateProjectionMatrix();

    const margin = clamp(W * 0.05, 20, 88);
    place[1].s = min((H - 92) / U / 2.06, (vw * 0.4) / 1.5);
    place[2].s = min(3.8, vw * 0.225);

    // Headlines are sized to the room they have, in either language.
    root.classList.add("fl-fit");
    const room = [W * 0.82, W / 2 - place[1].s * 0.76 * U - margin - W * 0.012, W * 0.262, W * 0.47 - margin, W * 0.48 - margin - 30];
    heads.forEach((h, k) => {
      h.style.fontSize = "";
      const allowed = wide ? room[k] : W - margin * 2;
      const widest = max(...[...h.querySelectorAll(".fl-block")].map((e) => e.getBoundingClientRect().width));
      if (widest > allowed) h.style.fontSize = `${((parseFloat(getComputedStyle(h).fontSize) * allowed) / widest) * 0.995}px`;
    });
    const bottom = texts.map((t, k) => t.getBoundingClientRect().bottom - sections[k].getBoundingClientRect().top);
    root.classList.remove("fl-fit");

    const across = vw - (2 * margin) / U;
    let top = 96;
    if (wide) {
      const under = (H / 2 - bottom[0]) / U;
      const s = min(vw * 0.43, 8.4);
      Object.assign(place[0], { x: 0, s, y: under - 0.55 - s * 0.42, tilt: -1.17, cone: 0.1 });
      Object.assign(place[1], { x: 0, y: -0.22 });
      Object.assign(place[2], { x: -vw * 0.012, y: -0.05, tilt: -0.46, cone: 0.5 });
      Object.assign(place[4], { x: -vw * 0.225, y: -0.3, s: min((H - 120) / U / 2.04, (vw * 0.42) / 1.6) });
      hangCurtain(curtain, across, 6);
    } else {
      const below = (k: number, gap = 14) => {
        const a = bottom[k] + gap;
        const b = H - 20;
        return { y: (H / 2 - (a + b) / 2) / U, h: max(1, (b - a) / U) };
      };
      let b = below(0, 0);
      Object.assign(place[0], { x: 0, y: b.y - b.h * 0.04, s: min(vw * 0.62, b.h * 0.95), tilt: -1, cone: 0.16 });
      b = below(1);
      Object.assign(place[1], { x: 0, y: b.y, s: min(across / 1.5, b.h / 2.04) });
      b = below(2);
      Object.assign(place[2], { x: 0, y: b.y, s: (min(across, b.h) / 2) * 0.94, tilt: -0.46, cone: 0.5 });
      top = bottom[3] + 22;
      hangCurtain(curtain, across, max(1.5, (H - top - 84) / U));
      b = below(4);
      Object.assign(place[4], { x: 0, y: b.y, s: min(across / 1.6, b.h / 2.06) });
    }
    Object.assign(place[3], { x: 0, y: (H / 2 - top) / U, s: 1 });
    Object.assign(rod.style, { left: `${margin}px`, right: `${margin}px`, top: `${top - 5}px` });
    labels.forEach((e, k) => {
      const [x, y] = curtain.ends[k];
      e.style.transform = `translate(${W / 2 + x * U}px, ${top - y * U + 12}px) translateX(-50%)`;
    });
  }

  /* ---- State ---------------------------------------------------------------------------------- */
  const pos = new Float32Array(N * 3);
  const vel = new Float32Array(N * 3);
  const from = new Float32Array(N * 3);
  const rgb = new Float32Array(N * 3).fill(1);
  const size = new Float32Array(N);
  const spin = new Float32Array(N);
  /** 0 on the string, 1 falling, 2 the bead that was pulled out. */
  const loose = new Uint8Array(N);
  const turn: THREE.Quaternion[] = [];
  const axis: THREE.Vector3[] = [];
  for (let i = 0; i < N; i++) {
    turn.push(new THREE.Quaternion().setFromEuler(new THREE.Euler(random() * 6, random() * 6, 0)));
    axis.push(new THREE.Vector3(noise(i) - 0.5, noise(i + 9) - 0.5, noise(i + 77) - 0.5).normalize());
    pos.set([(random() - 0.5) * 22, 9 + random() * 7, 1 + random() * 3], i * 3);
  }
  let time = 0;
  let chapter = 0;
  let reported = -1;
  let first = true;
  let movedAt = 0;
  let angle = 0;
  let cut = -1;
  let cutAt = 0;
  let waveAt = 3.6;
  let scanAt = -9;
  let scan: ScanState = "idle";
  let darkness = 1;
  let [yaw, push, held] = [0, 0, false];
  let ripple = { x: 0, y: 0, t: -9 };

  const setScan = (s: ScanState) => {
    if (s !== scan) events.onScan((scan = s));
  };
  const depart = () => {
    from.set(pos);
    movedAt = time;
  };
  const setCut = (i: number) => {
    if ((cut >= 0) !== i >= 0) events.onBroken(i >= 0);
    cut = i;
    if (i < 0) loose.fill(0);
    else cutAt = time;
  };
  const enter = (k: number) => {
    chapter = k;
    depart();
    setCut(-1);
    scanAt = k === 1 && !calm ? time + 2.3 : -9;
    setScan("idle");
    waveAt = time + 3;
  };

  /* ---- One frame ------------------------------------------------------------------------------ */
  const Z = new THREE.Vector3(0, 0, 1);
  const vec = new THREE.Vector3();
  const along = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const aim = new THREE.Quaternion();
  const twist = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const matrix = new THREE.Matrix4();
  const tint = new THREE.Color();

  let drawn = 0;
  function step(dt: number) {
    time += dt;
    const s = shapes[chapter];
    const P = place[chapter];
    const isKenya = s === kenya;
    const width = s.pitch * P.s;

    if (!held) {
      yaw *= exp(-dt * 2.2);
      push *= exp(-dt * 1.6);
    }
    if (s === collar) {
      angle += dt * ((calm || cut >= 0 ? 0 : chapter === 0 ? 0.07 : 0.1) + push);
      const sway = (chapter === 0 ? 0.4 : 1) * live;
      euler.set(P.tilt + 0.09 * sin(time * 0.43) * sway, 0.18 * sin(time * 0.31) * sway, 0);
    } else {
      euler.set((isKenya ? -0.34 : -0.05) + 0.07 * sin(time * 0.5) * live, yaw + (isKenya ? 0.26 : 0.13) * sin(time * 0.37) * live, 0);
    }
    tilt.setFromEuler(euler);

    const sinceMove = time - movedAt;
    const lift = P.s * (isKenya ? 0.42 : 0.16 + abs(sin(yaw)) * 0.7);
    const swing = (0.018 + 0.09 * exp(-max(0, sinceMove - 1.6) * 0.9)) * 0.35 * min(1, (5 / curtain.ends[0][1]) ** 2 * (wide ? 1 : 0.55)) * live;
    camera.position.z = calm ? CAM : first ? lerp(13, CAM, easeInOut(time / 3.4)) : CAM - 5.5 * sin(PI * clamp(sinceMove / 1.7)) ** 2;
    darkness += ((chapter === 0 ? 1 : 0) - darkness) * min(1, dt * 2.5);
    rim.intensity = 3.4 * darkness;
    sun.intensity = lerp(1.9, 1.25, darkness);

    // The hero sends a gold wave along the string every few seconds.
    if (chapter === 0 && live && time - waveAt > 11) waveAt = time;
    const wave = (time - waveAt) / 2.1;
    const waving = live === 1 && wave > 0 && wave < 1;
    const read = (time - scanAt) / 1.9;
    const reading = chapter === 1 && scanAt > 0 && read > 0 && read < 1 && scan !== "match";
    const line = lerp(1.12, -1.12, read);
    if (reading) setScan("reading");
    if (chapter === 1 && scanAt > 0 && read >= 1) setScan("match");
    const rippleAge = time - ripple.t;
    let busy = false;

    for (let i = 0; i < N; i++) {
      const j = i * 3;
      let x: number;
      let y: number;
      let z: number;
      let key: ColorKey = s.color[i];
      let big = s.on[i] ? width : 0;

      if (s === collar) {
        const th = collar.th[i] + angle;
        const r = collar.r[i] * P.s;
        vec.set(cos(th) * r, sin(th) * r, (1 - collar.r[i]) * P.s * P.cone + width * 0.5).applyQuaternion(tilt);
        along.set(-sin(th), cos(th), 0).applyQuaternion(tilt);
        x = P.x + vec.x;
        y = P.y + vec.y;
        z = vec.z + (chapter === 0 ? 0 : P.s * 0.42);
        key = collarColor(collar, i, COLLAR_COLORS[chapter]);
      } else if (s === curtain) {
        const drop = curtain.y[i] * curtain.y[i] * swing;
        x = P.x + curtain.x[i] + drop * sin(time * 1.1 + curtain.x[i] * 0.45);
        y = P.y + curtain.y[i];
        z = width * 0.52 + 0.25 + drop * 0.8 * (1 + sin(time * 0.8 + curtain.x[i] * 0.7));
        along.set(0, 1, 0);
      } else {
        let up = width * 0.52;
        if (isKenya) up += live * (sin(s.x[i] * 4.4 + s.y[i] * 2.2 - time * 1.5) * 0.5 + 0.5) ** 3 * width * 2;
        vec.set(s.x[i] * P.s, s.y[i] * P.s, up).applyQuaternion(tilt);
        along.set(cos(s.a[i]), sin(s.a[i]), 0).applyQuaternion(tilt);
        x = P.x + vec.x;
        y = P.y + vec.y;
        z = vec.z + lift;
        if (isKenya && live && i < kenya.border) {
          const g = (i - time * 46) % kenya.border;
          if ((g + kenya.border) % kenya.border < 26) key = "y";
        }
      }

      if (rippleAge < 1.7 && live) {
        const d = hypot(x - ripple.x, y - ripple.y) - rippleAge * 7.5;
        z += 1.15 * exp(-d * d * 1.6) * (1 - rippleAge / 1.7);
      }
      if (chapter === 0 && live) {
        const d2 = (i - ((time * 330) % (N * 1.9))) / 55;
        let h = exp(-d2 * d2) * 0.38;
        if (waving) {
          const d = (i - (1 - wave) * N) / 70;
          h += exp(-d * d) * 1.5;
          if (d > 0 && d < 9) key = "y";
        }
        y += h * P.s * 0.075;
      }
      if (chapter === 1) {
        if (reading) {
          const near = exp(-(((s.y[i] - line) / 0.1) ** 2));
          z += near * 0.85;
          if (near > 0.25) key = "r";
          if (s.y[i] > line + 0.12) key = "g";
        }
        if (scan === "match") {
          key = "g";
          const t = time - scanAt - 1.9;
          z += live * max(0, sin(t * 2.4 - hypot(s.x[i], s.y[i]) * 4)) * max(0, 1 - t / 3) * 0.5;
        }
      }

      // Pulled out: the string lets go bead by bead, and they drop to the bottom of the screen.
      if (cut >= 0 && i >= cut && !loose[i] && (i === cut || time - cutAt > 0.5 + (i - cut) * 0.00105)) {
        loose[i] = i === cut ? 2 : 1;
        const a = noise(i);
        const b = noise(i + 31);
        vel.set([(a - 0.5) * 5.5 + (pos[j] - P.x) * 0.75, b * 4.2, 1 + a * 4], j);
        spin[i] = (b - 0.35) * 13;
        from.set([pos[j], pos[j + 1], pos[j + 2]], j);
      }
      if (loose[i] === 1) {
        vel[j + 1] -= 15 * dt;
        vel[j + 2] -= 9 * dt;
        pos[j] += vel[j] * dt;
        pos[j + 1] += vel[j + 1] * dt;
        pos[j + 2] += vel[j + 2] * dt;
        if (pos[j + 2] < width * 0.5) {
          pos[j + 2] = width * 0.5;
          vel[j + 2] = abs(vel[j + 2]) * 0.45;
        }
        const floorY = -5 + width * (0.5 + noise(i + 5) * noise(i + 3) * 5.5);
        if (pos[j + 1] < floorY) {
          pos[j + 1] = floorY;
          vel[j + 1] = abs(vel[j + 1]) > 1 ? vel[j + 1] * -0.42 : 0;
          const grip = exp(-dt * 2.4);
          vel[j] *= grip;
          spin[i] *= grip;
        }
        turn[i].premultiply(twist.setFromAxisAngle(axis[i], spin[i] * dt));
      } else if (loose[i] === 2) {
        const e = easeOut((time - cutAt) / 1.1);
        pos[j] = lerp(from[j], P.x, e);
        pos[j + 1] = lerp(from[j + 1], P.y, e) + 0.08 * sin(time * 2) * e * live;
        pos[j + 2] = from[j + 2] + e * 5;
        turn[i].premultiply(twist.setFromAxisAngle(axis[i], dt * 1.1));
        big *= 1 + e * 3.4;
        key = "y";
      } else {
        const wait = first ? (i / N) * 1.5 + noise(i) * 0.12 : (i / N) * 0.62 + noise(i) * 0.1;
        const e0 = (time - movedAt - wait) / 1.05;
        const e = calm ? 1 : first ? easeOut(e0) : easeInOut(e0);
        if (e < 1) {
          // Travel in a slow whirl around the place the shape is forming.
          busy = true;
          const b = sin(PI * clamp(e));
          const whirl = first ? 0 : b * (chapter % 2 ? 1 : -1) * (0.55 + noise(i + 4) * 0.5);
          const bx = lerp(from[j], x, e) - P.x;
          const by = lerp(from[j + 1], y, e) - P.y;
          pos[j] = P.x + bx * cos(whirl) - by * sin(whirl) + b * (noise(i + 3) - 0.5) * 1.3;
          pos[j + 1] = P.y + bx * sin(whirl) + by * cos(whirl) + b * (noise(i + 8) - 0.5) * 1.1;
          pos[j + 2] = lerp(from[j + 2], z, e) + b * (1.4 + noise(i) * 2.6);
          if (e > 0) turn[i].premultiply(twist.setFromAxisAngle(axis[i], dt * 7 * (1 - e)));
        } else {
          pos[j] = x;
          pos[j + 1] = y;
          pos[j + 2] = z;
        }
        turn[i].slerp(aim.setFromUnitVectors(Z, along), min(1, dt * (e < 0.6 ? 1.5 : 11)));
      }

      size[i] += (big - size[i]) * min(1, dt * (size[i] ? 6 : 60));
      const c = color[key];
      const k = min(1, dt * (first ? 30 : 5.5));
      rgb[j] += (c.r - rgb[j]) * k;
      rgb[j + 1] += (c.g - rgb[j + 1]) * k;
      rgb[j + 2] += (c.b - rgb[j + 2]) * k;
      // Handmade beads are never identical: small differences in size and shade.
      scale.setScalar(max(size[i] * (0.95 + 0.09 * noise(i + 60)), 1e-4));
      beads.setMatrixAt(i, matrix.compose(vec.set(pos[j], pos[j + 1], pos[j + 2]), turn[i], scale));
      const shade = 0.84 + 0.22 * noise(i + 50);
      beads.setColorAt(i, tint.setRGB(rgb[j] * shade, rgb[j + 1] * shade, rgb[j + 2] * shade));
    }
    if (first && !busy && time > 3) first = false;
    wallMaterial.opacity += (SHADOW[chapter] - wallMaterial.opacity) * min(1, dt * 4);
    beads.instanceMatrix.needsUpdate = true;
    if (beads.instanceColor) beads.instanceColor.needsUpdate = true;
    wall.visible = wallMaterial.opacity > 0.01;
    // Shadows move slowly: redrawing them every second frame is enough.
    if (renderer) renderer.shadowMap.needsUpdate = ++drawn % 2 === 0;
    renderer?.render(scene, camera);
  }

  /* ---- Scrolling, dragging, tapping -------------------------------------------------------------- */
  const track = () => {
    const at = round(window.scrollY / H);
    const k = clamp(at, 0, 4);
    if (k !== chapter) {
      first = false;
      enter(k);
    }
    const report = window.scrollY > H * 4.6 ? 5 : k;
    if (report !== reported) events.onChapter((reported = report));
  };
  let lastX = 0;
  let moved = 0;
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("a, button")) return;
    held = true;
    lastX = e.clientX;
    moved = 0;
  };
  const move = (e: PointerEvent) => {
    if (!held) return;
    const d = e.clientX - lastX;
    lastX = e.clientX;
    moved += abs(d);
    yaw = clamp(yaw + d * 0.0035, -0.85, 0.85);
    push = clamp(push + d * 0.03, -5, 5);
  };
  const up = (e: PointerEvent) => {
    if (held && e.type === "pointerup" && moved < 6) ripple = { x: (e.clientX - W / 2) / U, y: (H / 2 - e.clientY) / U, t: time };
    held = false;
  };
  root.addEventListener("pointerdown", down);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  window.addEventListener("scroll", track, { passive: true });
  window.addEventListener("resize", layout);

  /* ---- Run ------------------------------------------------------------------------------------------ */
  let frame = 0;
  let last = performance.now();
  let average = 0.016;
  let frames = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    const raw = (now - last) / 1000;
    last = now;
    if (window.scrollY > H * 5) return; // past the flag: nothing to draw
    step(min(0.066, raw)); // keeps real time down to 15 frames a second
    if (raw < 0.25) average = average * 0.96 + raw * 0.04;
    // Slower graphics: draw fewer pixels rather than fewer frames.
    if (++frames > 60 && average > 0.028 && quality > 0.75) {
      quality = max(0.75, min(quality, devicePixelRatio || 1) * 0.8);
      frames = 0;
      layout();
    }
  };
  let gone = false;
  layout();
  track();
  document.fonts?.ready.then(() => !gone && layout());
  if (renderer) frame = requestAnimationFrame(loop);

  return {
    layout,
    scan: () => {
      setScan("idle");
      scanAt = max(time, 0.001);
      if (!renderer) setScan("match");
    },
    pull: () => {
      if (cut < 0) setCut(floor(N * 0.24));
      else {
        setCut(-1);
        depart();
      }
    },
    goTo: (k) => window.scrollTo({ top: k * H, behavior: calm ? "auto" : "smooth" }),
    destroy: () => {
      gone = true;
      cancelAnimationFrame(frame);
      root.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", layout);
      for (const m of [wall, beads, casters]) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
      scene.environment?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
      canvas.remove();
    },
  };
}
