import * as THREE from "three";
import { diceAudio } from "../audio/diceSound";
import {
  DICE_FINISHES,
  type CameraPreset,
  type DiceFinish,
  type DiceOutcomeType,
  type RollPhase,
} from "../types/dice";

function createFaceTexture(
  label: "大吉" | "大凶",
  bgHex: string,
  textHex: string,
  isDaxiong: boolean
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Smooth matte resin base matching Ichiban Kuji No.025 Risky Dice
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, size, size);

    // Subtle soft sheen across the center of each triangular face
    const grad = ctx.createRadialGradient(size * 0.5, size * 0.58, 20, size * 0.5, size * 0.58, size * 0.55);
    grad.addColorStop(0, "rgba(255,255,255,0.06)");
    grad.addColorStop(1, "rgba(0,0,0,0.18)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Engraved kanji (大吉 in crisp white, 大凶 in crisp vermilion red on the SAME matte body)
    ctx.save();
    ctx.translate(size * 0.5, size * 0.61);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '900 124px "Noto Serif TC", "Yu Mincho", "PMingLiU", serif';

    // Subtle debossed shadow for authentic molded Ichiban Kuji look
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillText(label, 3, 4);

    ctx.fillStyle = isDaxiong ? "#DC2626" : textHex;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class RiskyDiceScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private diceGroup: THREE.Group;
  private diceMesh: THREE.Mesh;
  private auraRing: THREE.Mesh;
  private rimLight: THREE.PointLight;

  private dajiNormal = new THREE.Vector3(0, 1, 0);
  private daxiongNormal = new THREE.Vector3(0, 1, 0);

  private phase: RollPhase = "idle_held";
  private animStart = 0;
  private rollDuration = 1280;
  private peakHeight = 3.5;
  private targetOutcome: DiceOutcomeType = "daji";
  private startPos = new THREE.Vector3(0, 2.9, 0);
  private targetPos = new THREE.Vector3(0, 1.08, 0);
  private arcControlPos = new THREE.Vector3(0, 1.08, 0);
  private liftStartPos = new THREE.Vector3(0, 1.85, 0);
  private startQuat = new THREE.Quaternion();
  private endQuat = new THREE.Quaternion();
  private spinAxis = new THREE.Vector3(1, 0.4, 0.2).normalize();
  private spinSpeed = 0.28;
  private bouncePlayed = [false, false, false];
  private rafId = 0;
  private resizeObserver: ResizeObserver;

  private cameraTargetPos = new THREE.Vector3(0, 7.6, 10.6);
  private cameraLookAt = new THREE.Vector3(0, 0.35, 0);
  private desiredLookAt = new THREE.Vector3(0, 0.35, 0);

  private onPhaseChange: (phase: RollPhase) => void;
  private onSettled: () => void;

  constructor(
    container: HTMLElement,
    initialFinish: DiceFinish,
    initialCamera: CameraPreset,
    onPhaseChange: (phase: RollPhase) => void,
    onSettled: () => void
  ) {
    this.container = container;
    this.onPhaseChange = onPhaseChange;
    this.onSettled = onSettled;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#0E0C16");
    this.scene.fog = new THREE.FogExp2("#0E0C16", 0.028);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    this.setCameraPreset(initialCamera, true);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    container.appendChild(this.renderer.domElement);

    // Studio Lighting to bring out matte black faceted bevels + large tray rim
    const ambient = new THREE.AmbientLight("#D9D4EA", 0.95);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight("#FFF8EB", 2.4);
    keyLight.position.set(5.5, 12.5, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 30;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight("#A5B4FC", 1.1);
    fillLight.position.set(-6, 7, -5);
    this.scene.add(fillLight);

    this.rimLight = new THREE.PointLight("#E8C36A", 3.2, 22);
    this.rimLight.position.set(-4.2, 4.5, -3.5);
    this.scene.add(this.rimLight);

    // Dark surrounding table surface below the tray
    const floorGeo = new THREE.PlaneGeometry(60, 60);
    const floorMat = new THREE.MeshStandardMaterial({
      color: "#0A0810",
      roughness: 0.92,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.55;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Large Visible Octagonal Dice Tray (大骰盤) underneath the dice
    const trayGroup = new THREE.Group();

    // 1. Recessed velvet/felt tray floor (radius 5.4)
    const trayFloorGeo = new THREE.CylinderGeometry(5.45, 5.65, 0.4, 8);
    const trayFloorMat = new THREE.MeshStandardMaterial({
      color: "#1B2A26", // Deep emerald-slate casino/G.I. felt so matte black dice pops clearly
      roughness: 0.88,
      metalness: 0.08,
    });
    const trayFloor = new THREE.Mesh(trayFloorGeo, trayFloorMat);
    trayFloor.position.y = -0.2;
    trayFloor.receiveShadow = true;
    trayGroup.add(trayFloor);

    // 2. Raised octagonal outer tray wall (clearly visible dish rim)
    const outerRadius = 6.0;
    const innerRadius = 5.35;
    const trayShape = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * outerRadius;
      const y = Math.sin(a) * outerRadius;
      if (i === 0) trayShape.moveTo(x, y);
      else trayShape.lineTo(x, y);
    }
    trayShape.closePath();

    const holePath = new THREE.Path();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * innerRadius;
      const y = Math.sin(a) * innerRadius;
      if (i === 0) holePath.moveTo(x, y);
      else holePath.lineTo(x, y);
    }
    holePath.closePath();
    trayShape.holes.push(holePath);

    const wallGeo = new THREE.ExtrudeGeometry(trayShape, {
      depth: 0.85,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    wallGeo.rotateX(-Math.PI / 2);
    const wallMat = new THREE.MeshStandardMaterial({
      color: "#2C1F1A", // Rich dark walnut/mahogany wooden tray wall
      roughness: 0.48,
      metalness: 0.2,
    });
    const trayWall = new THREE.Mesh(wallGeo, wallMat);
    trayWall.position.y = -0.25;
    trayWall.castShadow = true;
    trayWall.receiveShadow = true;
    trayGroup.add(trayWall);

    // 3. Subtle gold trim inlay along the top edge of the tray rim
    const rimTrimGeo = new THREE.RingGeometry(5.48, 5.62, 8);
    const rimTrimMat = new THREE.MeshStandardMaterial({
      color: "#D4AF37",
      roughness: 0.35,
      metalness: 0.78,
      side: THREE.DoubleSide,
    });
    const rimTrim = new THREE.Mesh(rimTrimGeo, rimTrimMat);
    rimTrim.rotation.x = -Math.PI / 2;
    rimTrim.rotation.z = Math.PI / 8;
    rimTrim.position.y = 0.71;
    trayGroup.add(rimTrim);

    // 4. Inner subtle Nen circle on the tray floor
    const ringGeo = new THREE.RingGeometry(3.55, 3.68, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#E8C36A",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.38,
    });
    this.auraRing = new THREE.Mesh(ringGeo, ringMat);
    this.auraRing.rotation.x = -Math.PI / 2;
    this.auraRing.position.y = 0.015;
    trayGroup.add(this.auraRing);

    this.scene.add(trayGroup);

    // Build authentic 20-sided Ichiban Kuji Risky Dice (no harsh gold wireframe)
    const { geometry, dajiNormal, daxiongNormal } = this.buildRiskyDiceGeometry(1.22);
    this.dajiNormal = dajiNormal;
    this.daxiongNormal = daxiongNormal;

    this.diceMesh = new THREE.Mesh(geometry, this.createDiceMaterials(initialFinish));
    this.diceMesh.castShadow = true;
    this.diceMesh.receiveShadow = true;

    // Very subtle dark-satin edge highlight to keep facets readable like real molded resin
    const edges = new THREE.EdgesGeometry(geometry);
    const lineMat = new THREE.LineBasicMaterial({ color: "#4A4E5A", transparent: true, opacity: 0.32 });
    const subtleEdges = new THREE.LineSegments(edges, lineMat);
    this.diceMesh.add(subtleEdges);

    this.diceGroup = new THREE.Group();
    this.diceGroup.add(this.diceMesh);
    this.diceGroup.position.set(0, 1.85, 0);
    this.scene.add(this.diceGroup);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private buildRiskyDiceGeometry(radius: number): {
    geometry: THREE.BufferGeometry;
    dajiNormal: THREE.Vector3;
    daxiongNormal: THREE.Vector3;
  } {
    const geom = new THREE.IcosahedronGeometry(radius, 0);
    const nonIndexed = geom.index ? geom.toNonIndexed() : geom;
    const pos = nonIndexed.getAttribute("position");
    const faceCount = pos.count / 3; // 20 faces

    const uvs = new Float32Array(pos.count * 2);
    nonIndexed.clearGroups();

    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const normal = new THREE.Vector3();

    let daxiongNormal = new THREE.Vector3(0, 1, 0);
    let dajiNormal = new THREE.Vector3(0, 1, 0);

    for (let f = 0; f < faceCount; f++) {
      const i0 = f * 3;
      uvs[(i0 + 0) * 2] = 0.5;
      uvs[(i0 + 0) * 2 + 1] = 0.9;
      uvs[(i0 + 1) * 2] = 0.08;
      uvs[(i0 + 1) * 2 + 1] = 0.12;
      uvs[(i0 + 2) * 2] = 0.92;
      uvs[(i0 + 2) * 2 + 1] = 0.12;

      // Face 0 = 大凶 (1/20), Faces 1..19 = 大吉 (19/20)
      const matIndex = f === 0 ? 1 : 0;
      nonIndexed.addGroup(i0, 3, matIndex);

      if (f === 0 || f === 1) {
        a.fromBufferAttribute(pos, i0);
        b.fromBufferAttribute(pos, i0 + 1);
        c.fromBufferAttribute(pos, i0 + 2);
        ab.subVectors(b, a);
        ac.subVectors(c, a);
        normal.crossVectors(ab, ac).normalize();
        if (f === 0) daxiongNormal = normal.clone();
        if (f === 1) dajiNormal = normal.clone();
      }
    }

    nonIndexed.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    nonIndexed.computeVertexNormals();
    return { geometry: nonIndexed, dajiNormal, daxiongNormal };
  }

  private createDiceMaterials(finishId: DiceFinish): THREE.MeshStandardMaterial[] {
    const finish = DICE_FINISHES.find((f) => f.id === finishId) ?? DICE_FINISHES[0];
    const dajiTex = createFaceTexture("大吉", finish.bodyHex, finish.textHex, false);
    // Authentic Ichiban Kuji look: 大凶 face shares the EXACT same matte body color, only the kanji is red!
    const daxiongTex = createFaceTexture("大凶", finish.bodyHex, "#DC2626", true);

    return [
      new THREE.MeshStandardMaterial({
        map: dajiTex,
        roughness: 0.46,
        metalness: 0.12,
      }),
      new THREE.MeshStandardMaterial({
        map: daxiongTex,
        roughness: 0.46,
        metalness: 0.12,
      }),
    ];
  }

  setFinish(finish: DiceFinish): void {
    const oldMats = Array.isArray(this.diceMesh.material) ? this.diceMesh.material : [this.diceMesh.material];
    oldMats.forEach((m) => m.dispose());
    this.diceMesh.material = this.createDiceMaterials(finish);
  }

  setCameraPreset(preset: CameraPreset, immediate = false): void {
    const isPortrait =
      (this.container.clientWidth || window.innerWidth) < (this.container.clientHeight || window.innerHeight);
    const distScale = isPortrait ? 1.32 : 1.0;

    if (preset === "top") {
      this.cameraTargetPos.set(0, 12.8 * distScale, 2.2 * distScale);
    } else if (preset === "close") {
      this.cameraTargetPos.set(0, 4.8 * distScale, 6.2 * distScale);
    } else {
      // Wide enough to clearly showcase the large octagonal dice tray underneath
      this.cameraTargetPos.set(0, 7.6 * distScale, 10.6 * distScale);
    }

    if (immediate) {
      this.camera.position.copy(this.cameraTargetPos);
      this.camera.lookAt(this.cameraLookAt);
    }
  }

  private setPhase(next: RollPhase): void {
    this.phase = next;
    this.onPhaseChange(next);
  }

  beginLift(): void {
    this.liftStartPos.copy(this.diceGroup.position);
    this.desiredLookAt.set(0, 0.35, 0);
    this.setPhase("lifting");
    this.animStart = performance.now();
  }

  prepareDice(): void {
    this.desiredLookAt.set(0, 0.35, 0);
    this.setPhase("idle_held");
    this.rimLight.color.set("#E8C36A");
    (this.auraRing.material as THREE.MeshBasicMaterial).color.set("#E8C36A");
  }

  rollDice(outcome: DiceOutcomeType): void {
    this.targetOutcome = outcome;
    this.startQuat.copy(this.diceMesh.quaternion);
    this.startPos.copy(this.diceGroup.position);

    // Randomize free-fall landing coordinates anywhere inside the octagonal tray (left, right, forward, back)
    const restY = 1.08;
    const angle = Math.random() * Math.PI * 2;
    const radius = 0.55 + Math.random() * 2.85; // stays well inside innerRadius (5.35)
    const tx = Math.cos(angle) * radius;
    const tz = Math.sin(angle) * radius;
    this.targetPos.set(tx, restY, tz);

    // Add a random lateral curve control point for organic free-fall momentum & bounce
    const perpAngle = angle + (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
    const curveOffset = (Math.random() - 0.5) * 1.6;
    this.arcControlPos.set(
      (this.startPos.x + tx) * 0.5 + Math.cos(perpAngle) * curveOffset,
      restY,
      (this.startPos.z + tz) * 0.5 + Math.sin(perpAngle) * curveOffset
    );

    // Gently frame the landing area without losing sight of the full tray
    this.desiredLookAt.set(tx * 0.22, 0.35, tz * 0.22);

    // Align target face normal straight up (+Y) with a random horizontal yaw rotation
    const targetNormal = outcome === "daxiong" ? this.daxiongNormal : this.dajiNormal;
    const up = new THREE.Vector3(0, 1, 0);
    const faceUpQuat = new THREE.Quaternion().setFromUnitVectors(targetNormal, up);
    const randomYawQuat = new THREE.Quaternion().setFromAxisAngle(up, Math.random() * Math.PI * 2);
    this.endQuat.multiplyQuaternions(randomYawQuat, faceUpQuat);

    this.spinAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    this.spinSpeed = 0.24 + Math.random() * 0.14;
    this.peakHeight = 3.0 + Math.random() * 1.15;
    this.rollDuration = 1160 + Math.random() * 260;

    this.bouncePlayed = [false, false, false];
    this.animStart = performance.now();
    this.setPhase("tossing");
  }

  private handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const tSec = now * 0.001;

    this.camera.position.lerp(this.cameraTargetPos, 0.08);
    this.cameraLookAt.lerp(this.desiredLookAt, 0.07);
    this.camera.lookAt(this.cameraLookAt);

    this.auraRing.rotation.z = tSec * 0.16;

    if (this.phase === "idle_held") {
      this.diceGroup.position.lerp(new THREE.Vector3(0, 1.85 + Math.sin(tSec * 2.1) * 0.15, 0), 0.1);
      this.diceMesh.rotation.y += 0.007;
      this.diceMesh.rotation.x += 0.0035;
    } else if (this.phase === "lifting") {
      const elapsed = Math.min(1, (now - this.animStart) / 360);
      const easeOut = 1 - Math.pow(1 - elapsed, 2);
      const liftX = THREE.MathUtils.lerp(this.liftStartPos.x, 0, easeOut) + Math.sin(tSec * 28) * 0.06;
      const liftY = THREE.MathUtils.lerp(this.liftStartPos.y, 3.1, easeOut);
      const liftZ = THREE.MathUtils.lerp(this.liftStartPos.z, 0, easeOut);
      this.diceGroup.position.set(liftX, liftY, liftZ);
      this.diceMesh.rotation.y += 0.14;
      this.diceMesh.rotation.x += 0.09;
    } else if (this.phase === "tossing") {
      const p = Math.min(1, (now - this.animStart) / this.rollDuration);
      const restY = this.targetPos.y;

      // Realistic decelerating horizontal free-fall + roll along quadratic Bezier path
      const easeMove = 1 - Math.pow(1 - p, 2.2);
      const inv = 1 - easeMove;
      const x =
        inv * inv * this.startPos.x +
        2 * inv * easeMove * this.arcControlPos.x +
        easeMove * easeMove * this.targetPos.x;
      const z =
        inv * inv * this.startPos.z +
        2 * inv * easeMove * this.arcControlPos.z +
        easeMove * easeMove * this.targetPos.z;

      let y = restY;
      if (p < 0.5) {
        const u = p / 0.5;
        // Free-fall parabolic drop from lift height with slight upward toss apex
        const startDrop = THREE.MathUtils.lerp(this.startPos.y, restY, u * u);
        y = startDrop + Math.sin(u * Math.PI) * (this.peakHeight * 0.55);
      } else if (p < 0.77) {
        if (!this.bouncePlayed[0]) {
          this.bouncePlayed[0] = true;
          diceAudio.playBounce(1.0);
        }
        const u = (p - 0.5) / 0.27;
        y = restY + Math.sin(u * Math.PI) * (this.peakHeight * 0.3);
      } else {
        if (!this.bouncePlayed[1]) {
          this.bouncePlayed[1] = true;
          diceAudio.playBounce(0.55);
        }
        const u = (p - 0.77) / 0.23;
        y = restY + Math.sin(u * Math.PI) * (this.peakHeight * 0.09);
      }

      this.diceGroup.position.set(x, y, z);

      if (p < 0.72) {
        this.diceMesh.rotateOnAxis(this.spinAxis, this.spinSpeed * (1 - p * 0.45));
      } else {
        const settleU = (p - 0.72) / 0.28;
        this.diceMesh.quaternion.slerp(this.endQuat, Math.min(1, settleU * 0.35 + 0.12));
      }

      if (p >= 1) {
        if (!this.bouncePlayed[2]) {
          this.bouncePlayed[2] = true;
          diceAudio.playBounce(0.3);
        }
        this.diceGroup.position.copy(this.targetPos);
        this.diceMesh.quaternion.copy(this.endQuat);
        const accent = this.targetOutcome === "daxiong" ? "#EF4444" : "#E8C36A";
        this.rimLight.color.set(accent);
        (this.auraRing.material as THREE.MeshBasicMaterial).color.set(accent);
        this.setPhase("settled");
        this.onSettled();
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
