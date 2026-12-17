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
  borderHex: string,
  isDaxiong: boolean
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, size, size);

    // Subtle radial sheen
    const grad = ctx.createRadialGradient(size / 2, size * 0.56, 12, size / 2, size * 0.56, size * 0.6);
    grad.addColorStop(0, isDaxiong ? "rgba(255,60,60,0.28)" : "rgba(255,235,180,0.22)");
    grad.addColorStop(1, "rgba(0,0,0,0.25)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Equilateral triangle border matching face UV
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.14);
    ctx.lineTo(size * 0.88, size * 0.84);
    ctx.lineTo(size * 0.12, size * 0.84);
    ctx.closePath();
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 7;
    ctx.stroke();

    // Kanji label centered at triangle centroid (x=0.5, y=0.61)
    ctx.fillStyle = textHex;
    ctx.font = '900 58px "Noto Serif TC", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, size * 0.5, size * 0.62);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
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
  private targetOutcome: DiceOutcomeType = "daji";
  private startQuat = new THREE.Quaternion();
  private endQuat = new THREE.Quaternion();
  private spinAxis = new THREE.Vector3(1, 0.4, 0.2).normalize();
  private bouncePlayed = [false, false, false];
  private rafId = 0;
  private resizeObserver: ResizeObserver;

  private cameraTargetPos = new THREE.Vector3(0, 5.4, 7.6);
  private cameraLookAt = new THREE.Vector3(0, 0.7, 0);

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
    this.scene.background = new THREE.Color("#0D0B14");
    this.scene.fog = new THREE.FogExp2("#0D0B14", 0.045);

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
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // Lighting
    const ambient = new THREE.AmbientLight("#C7B8E8", 0.65);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight("#FFF3D6", 2.2);
    keyLight.position.set(4.5, 9.5, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 25;
    this.scene.add(keyLight);

    this.rimLight = new THREE.PointLight("#E8C36A", 3.0, 16);
    this.rimLight.position.set(-3.5, 3.2, -2.5);
    this.scene.add(this.rimLight);

    // Greed Island Hexagonal Altar Table
    const tableGeo = new THREE.CylinderGeometry(4.4, 4.8, 0.4, 6);
    const tableMat = new THREE.MeshStandardMaterial({
      color: "#171224",
      roughness: 0.72,
      metalness: 0.25,
    });
    const table = new THREE.Mesh(tableGeo, tableMat);
    table.position.y = -0.2;
    table.receiveShadow = true;
    this.scene.add(table);

    // Golden Nen Aura Ring on the table
    const ringGeo = new THREE.RingGeometry(2.35, 2.52, 6);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#E8C36A",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    this.auraRing = new THREE.Mesh(ringGeo, ringMat);
    this.auraRing.rotation.x = -Math.PI / 2;
    this.auraRing.position.y = 0.015;
    this.scene.add(this.auraRing);

    // Build 20-sided Risky Dice (IcosahedronGeometry with 19 Daji faces + 1 Daxiong face)
    const { geometry, dajiNormal, daxiongNormal } = this.buildRiskyDiceGeometry(1.18);
    this.dajiNormal = dajiNormal;
    this.daxiongNormal = daxiongNormal;

    this.diceMesh = new THREE.Mesh(geometry, this.createDiceMaterials(initialFinish));
    this.diceMesh.castShadow = true;
    this.diceMesh.receiveShadow = true;

    // Gold wireframe edges for crisp Ichiban Kuji faceted look
    const edges = new THREE.EdgesGeometry(geometry);
    const lineMat = new THREE.LineBasicMaterial({ color: "#D4AF37", transparent: true, opacity: 0.65 });
    const wireframe = new THREE.LineSegments(edges, lineMat);
    this.diceMesh.add(wireframe);

    this.diceGroup = new THREE.Group();
    this.diceGroup.add(this.diceMesh);
    this.diceGroup.position.set(0, 1.55, 0);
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
      // Assign crisp equilateral UV per triangle face
      uvs[(i0 + 0) * 2] = 0.5;
      uvs[(i0 + 0) * 2 + 1] = 0.88;
      uvs[(i0 + 1) * 2] = 0.1;
      uvs[(i0 + 1) * 2 + 1] = 0.14;
      uvs[(i0 + 2) * 2] = 0.9;
      uvs[(i0 + 2) * 2 + 1] = 0.14;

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
    const dajiTex = createFaceTexture("大吉", finish.bodyHex, finish.textHex, finish.edgeHex, false);
    const daxiongTex = createFaceTexture("大凶", "#3D0A0E", "#FF4D4D", "#FF3B30", true);

    return [
      new THREE.MeshStandardMaterial({
        map: dajiTex,
        roughness: 0.32,
        metalness: 0.22,
      }),
      new THREE.MeshStandardMaterial({
        map: daxiongTex,
        roughness: 0.28,
        metalness: 0.3,
        emissive: new THREE.Color("#4A070A"),
        emissiveIntensity: 0.45,
      }),
    ];
  }

  setFinish(finish: DiceFinish): void {
    const oldMats = Array.isArray(this.diceMesh.material) ? this.diceMesh.material : [this.diceMesh.material];
    oldMats.forEach((m) => m.dispose());
    this.diceMesh.material = this.createDiceMaterials(finish);
  }

  setCameraPreset(preset: CameraPreset, immediate = false): void {
    const isPortrait = (this.container.clientWidth || window.innerWidth) < (this.container.clientHeight || window.innerHeight);
    const distScale = isPortrait ? 1.28 : 1.0;

    if (preset === "top") {
      this.cameraTargetPos.set(0, 8.6 * distScale, 1.4 * distScale);
    } else if (preset === "close") {
      this.cameraTargetPos.set(0, 3.8 * distScale, 4.8 * distScale);
    } else {
      this.cameraTargetPos.set(0, 5.2 * distScale, 7.2 * distScale);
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
    this.setPhase("lifting");
    this.animStart = performance.now();
  }

  prepareDice(): void {
    this.setPhase("idle_held");
    this.rimLight.color.set("#E8C36A");
    (this.auraRing.material as THREE.MeshBasicMaterial).color.set("#E8C36A");
  }

  rollDice(outcome: DiceOutcomeType): void {
    this.targetOutcome = outcome;
    this.startQuat.copy(this.diceMesh.quaternion);

    // Align target face normal directly upward (+Y) so player clearly reads 大吉 or 大凶
    const targetNormal = outcome === "daxiong" ? this.daxiongNormal : this.dajiNormal;
    const up = new THREE.Vector3(0, 1, 0);
    this.endQuat.setFromUnitVectors(targetNormal, up);

    this.spinAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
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

    // Smooth camera interpolation
    this.camera.position.lerp(this.cameraTargetPos, 0.08);
    this.camera.lookAt(this.cameraLookAt);

    // Rotate subtle Nen aura ring
    this.auraRing.rotation.z = tSec * 0.22;

    if (this.phase === "idle_held") {
      this.diceGroup.position.set(0, 1.55 + Math.sin(tSec * 2.1) * 0.14, 0);
      this.diceMesh.rotation.y += 0.008;
      this.diceMesh.rotation.x += 0.004;
    } else if (this.phase === "lifting") {
      const elapsed = Math.min(1, (now - this.animStart) / 360);
      this.diceGroup.position.set(
        Math.sin(tSec * 28) * 0.06,
        1.55 + elapsed * 1.15,
        0
      );
      this.diceMesh.rotation.y += 0.14;
      this.diceMesh.rotation.x += 0.09;
    } else if (this.phase === "tossing") {
      const duration = 1250;
      const p = Math.min(1, (now - this.animStart) / duration);
      const restY = 1.08;

      // Multi-bounce vertical trajectory
      let y = restY;
      if (p < 0.52) {
        const u = p / 0.52;
        y = restY + Math.sin(u * Math.PI) * 3.1;
      } else if (p < 0.78) {
        if (!this.bouncePlayed[0]) {
          this.bouncePlayed[0] = true;
          diceAudio.playBounce(1.0);
        }
        const u = (p - 0.52) / 0.26;
        y = restY + Math.sin(u * Math.PI) * 0.95;
      } else {
        if (!this.bouncePlayed[1]) {
          this.bouncePlayed[1] = true;
          diceAudio.playBounce(0.55);
        }
        const u = (p - 0.78) / 0.22;
        y = restY + Math.sin(u * Math.PI) * 0.26;
      }

      const spread = (1 - p) * 0.65;
      this.diceGroup.position.set(Math.sin(p * 7) * spread, y, Math.cos(p * 6) * spread * 0.5);

      // Fast spin transitioning smoothly into exact target face quaternion
      if (p < 0.72) {
        this.diceMesh.rotateOnAxis(this.spinAxis, 0.28 * (1 - p * 0.5));
      } else {
        const settleU = (p - 0.72) / 0.28;
        this.diceMesh.quaternion.slerp(this.endQuat, Math.min(1, settleU * 0.35 + 0.12));
      }

      if (p >= 1) {
        if (!this.bouncePlayed[2]) {
          this.bouncePlayed[2] = true;
          diceAudio.playBounce(0.3);
        }
        this.diceGroup.position.set(0, restY, 0);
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
