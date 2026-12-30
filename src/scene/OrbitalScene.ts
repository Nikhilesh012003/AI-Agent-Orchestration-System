import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type {
  AgentNode,
  CameraPreset,
  EdgeRunState,
  NodeRunStatus,
  Workflow,
  WorkflowEdge,
  WorkflowRun,
} from '../types/workflow';
import {
  applyNodeStatusVisual,
  buildNodeRig,
  createSharedNodeMaterials,
  getNodeLabelPayload,
  refreshNodeLabel,
  refreshRigPlaqueTheme,
  type NodeRig,
  type SharedNodeMaterials,
} from './nodeModels';
import { THEME_BY_ID, type ThemeId } from '../lib/themes';
import {
  createStageFloorTexture,
  createStudioTextures,
  type PlaquePalette,
  type StudioTextures,
} from './textures';

const PLAQUE_PALETTES: Record<ThemeId, PlaquePalette> = {
  orbital: {
    bg: '#f5f7fa',
    border: 'rgba(15, 23, 42, 0.16)',
    title: '#0f172a',
    subtitle: '#475569',
  },
  sandstone: {
    bg: '#faf5ec',
    border: 'rgba(84, 62, 40, 0.24)',
    title: '#271e15',
    subtitle: '#62503e',
  },
  obsidian: {
    bg: '#161f2d',
    border: 'rgba(148, 163, 184, 0.34)',
    title: '#f1f5f9',
    subtitle: '#a8b5c8',
  },
  cobalt: {
    bg: '#112540',
    border: 'rgba(125, 211, 252, 0.34)',
    title: '#f0f9ff',
    subtitle: '#a5c6e3',
  },
};

interface EdgeRig {
  id: string;
  sourceId: string;
  targetId: string;
  curve: THREE.CatmullRomCurve3;
  tube: THREE.Mesh;
  tubeMat: THREE.MeshStandardMaterial;
  collar: THREE.Mesh;
  collarMat: THREE.MeshStandardMaterial;
  hitTube: THREE.Mesh;
  conditionType: WorkflowEdge['conditionType'];
  dispose: () => void;
}

interface DataPacket {
  edgeId: string;
  targetNodeId: string;
  t: number;
  speed: number;
  mesh: THREE.Group;
  mat: THREE.MeshStandardMaterial;
  active: boolean;
}

export interface SceneCallbacks {
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onMoveNodeEnd: (nodeId: string, position: { x: number; z: number }) => void;
  onContextLost: (lost: boolean) => void;
}

// Pre-allocated math helpers (zero per-frame GC allocations)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _pointer = new THREE.Vector2();
const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _dragHit = new THREE.Vector3();
const _dragOffset = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) || '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

const EDGE_STATUS_STYLES = {
  idle: { color: 0x94a3b8, emissive: 0x000000, emissiveIntensity: 0, opacity: 0.92 },
  evaluating: { color: 0xd97706, emissive: 0xd97706, emissiveIntensity: 0.65, opacity: 1.0 },
  active: { color: 0x2563eb, emissive: 0x2563eb, emissiveIntensity: 0.75, opacity: 1.0 },
  traversed: { color: 0x059669, emissive: 0x059669, emissiveIntensity: 0.5, opacity: 1.0 },
  skipped: { color: 0xcbd5e1, emissive: 0x000000, emissiveIntensity: 0, opacity: 0.38 },
};

export class OrbitalScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private isSoftwareGl: boolean;
  private maxAnisotropy: number;
  private textures: StudioTextures;
  private sharedNodeMats: SharedNodeMaterials;
  private callbacks: SceneCallbacks;

  private nodeRigs = new Map<string, NodeRig>();
  private nodeLabelEls = new Map<
    string,
    {
      root: HTMLButtonElement;
      accent: HTMLSpanElement;
      title: HTMLSpanElement;
      status: HTMLSpanElement;
      role: HTMLSpanElement;
      tokens: HTMLSpanElement;
    }
  >();
  private labelLayer: HTMLDivElement;
  private edgeRigs = new Map<string, EdgeRig>();
  private packetPool: DataPacket[] = [];
  private nodesGroup = new THREE.Group();
  private edgesGroup = new THREE.Group();
  private packetsGroup = new THREE.Group();

  private workflowSig = '';
  private selectedNodeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private currentRun: WorkflowRun | null = null;
  private currentThemeId: ThemeId = 'orbital';

  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private outerFloorMat!: THREE.MeshStandardMaterial;
  private stageMat!: THREE.MeshStandardMaterial;
  private customStageTex: THREE.CanvasTexture | null = null;
  private trimMat!: THREE.MeshStandardMaterial;
  private outerRailMat!: THREE.MeshStandardMaterial;
  private orbitArcMat!: THREE.MeshStandardMaterial;
  private orbitArcs: Array<{
    group: THREE.Group;
    dir: 1 | -1; // -1 = clockwise viewed from top, +1 = counter-clockwise
    speed: number;
  }> = [];

  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private ambientPacketTimer = 0;
  private disposed = false;

  private camTransitionActive = false;
  private draggingNodeId: string | null = null;
  private pointerDownPos = { x: 0, y: 0 };
  private lastHoverCheck = 0;

  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'orbital-label-layer';
    container.appendChild(this.labelLayer);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe4e9f0);
    this.scene.fog = new THREE.Fog(0xdce3ec, 28, 72);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 140);
    this.camera.position.set(0, 12.2, 18.8);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.065;
    this.controls.maxPolarAngle = Math.PI / 2.08;
    this.controls.minPolarAngle = 0.22;
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 38;
    this.controls.target.set(0, 0.85, 0);
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.camTransitionActive = false;
    });

    this.raycaster.layers.set(1);

    this.textures = createStudioTextures(this.maxAnisotropy);
    this.sharedNodeMats = createSharedNodeMaterials(this.textures, this.isSoftwareGl);

    this.setupLighting();
    this.setupArchitecturalStage();

    this.scene.add(this.edgesGroup);
    this.scene.add(this.nodesGroup);
    this.scene.add(this.packetsGroup);
    this.initPacketPool(18);

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastTime = performance.now();
    this.tick();
  }

  private setupLighting(): void {
    // Cool sky / slate ground fill
    this.hemiLight = new THREE.HemisphereLight(0xcbe0f7, 0x8f99a8, 1.18);
    this.hemiLight.position.set(0, 26, 0);
    this.scene.add(this.hemiLight);

    // Warm directional key light with tight orthographic shadow frustum
    this.keyLight = new THREE.DirectionalLight(0xfff4e0, 2.05);
    this.keyLight.position.set(12, 22, 13);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.width = 2048;
    this.keyLight.shadow.mapSize.height = 2048;
    this.keyLight.shadow.camera.near = 4;
    this.keyLight.shadow.camera.far = 52;
    this.keyLight.shadow.camera.left = -16;
    this.keyLight.shadow.camera.right = 16;
    this.keyLight.shadow.camera.top = 14;
    this.keyLight.shadow.camera.bottom = -14;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);

    // Cool subtle rim light from opposite rear quarter
    this.rimLight = new THREE.DirectionalLight(0xd2e4ff, 0.9);
    this.rimLight.position.set(-14, 11, -15);
    this.scene.add(this.rimLight);

    // Elongated studio softboxes for crisp brushed-metal & glass highlights
    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const boxA = new THREE.RectAreaLight(0xffffff, 2.2, 18, 5);
      boxA.position.set(0, 14, -12);
      boxA.lookAt(0, 1, 0);
      this.scene.add(boxA);

      const boxB = new THREE.RectAreaLight(0xeef5ff, 1.6, 14, 4);
      boxB.position.set(-16, 9, 8);
      boxB.lookAt(0, 1, 0);
      this.scene.add(boxB);
    }
  }

  private setupArchitecturalStage(): void {
    // Infinite-feeling studio ground field matching horizon fog
    this.outerFloorMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.9,
      metalness: 0.02,
    });
    const outerFloor = new THREE.Mesh(
      new THREE.CircleGeometry(72, 64),
      this.outerFloorMat,
    );
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.04;
    outerFloor.receiveShadow = true;
    this.scene.add(outerFloor);

    // Central etched orbital glass/ceramic dial plate (polygonOffset to prevent z-fighting)
    this.stageMat = new THREE.MeshStandardMaterial({
      map: this.textures.stageFloor,
      roughness: 0.72,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const stagePlate = new THREE.Mesh(new THREE.CircleGeometry(15.2, 72), this.stageMat);
    stagePlate.rotation.x = -Math.PI / 2;
    stagePlate.position.y = 0;
    stagePlate.receiveShadow = true;
    this.scene.add(stagePlate);

    // Machined brushed aluminum perimeter ring framing the orbital workbench
    const trimGeo = new THREE.TorusGeometry(15.25, 0.14, 14, 96);
    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0xc5cdd8,
      map: this.textures.brushedAlbedo,
      bumpMap: this.textures.brushedBump,
      bumpScale: 0.01,
      roughnessMap: this.textures.brushedRoughness,
      roughness: 0.25,
      metalness: 0.9,
    });
    const trimRing = new THREE.Mesh(trimGeo, this.trimMat);
    trimRing.rotation.x = Math.PI / 2;
    trimRing.position.y = 0.02;
    trimRing.receiveShadow = true;
    this.scene.add(trimRing);

    // Outer subtle suspended horizon datum ring
    this.outerRailMat = new THREE.MeshStandardMaterial({
      color: 0xb6c0ce,
      roughness: 0.35,
      metalness: 0.75,
      transparent: true,
      opacity: 0.55,
    });
    const outerRail = new THREE.Mesh(
      new THREE.TorusGeometry(20.5, 0.055, 10, 96),
      this.outerRailMat,
    );
    outerRail.rotation.x = Math.PI / 2;
    outerRail.position.y = 1.4;
    this.scene.add(outerRail);

    // Three sleek minimalist open-arc metallic rings aligned with the existing floor circles
    // (pure thin arcs, zero clock markings) gliding CW -> CCW -> CW beneath the standing nodes
    this.orbitArcMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.28,
      metalness: 0.82,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    const arcSpecs: Array<{
      radius: number;
      tube: number;
      arcs: number;
      span: number;
      dir: 1 | -1;
      speed: number;
    }> = [
      { radius: 14.05, tube: 0.032, arcs: 2, span: Math.PI * 0.72, dir: -1, speed: 0.11 }, // outer: clockwise
      { radius: 9.55, tube: 0.026, arcs: 2, span: Math.PI * 0.68, dir: 1, speed: 0.15 },   // middle: counter-clockwise
      { radius: 4.85, tube: 0.022, arcs: 1, span: Math.PI * 1.32, dir: -1, speed: 0.2 },   // inner: clockwise
    ];

    for (const spec of arcSpecs) {
      const grp = new THREE.Group();
      grp.position.y = 0.012;
      const geo = new THREE.TorusGeometry(spec.radius, spec.tube, 8, 96, spec.span);
      for (let i = 0; i < spec.arcs; i += 1) {
        const mesh = new THREE.Mesh(geo, this.orbitArcMat);
        mesh.rotation.x = Math.PI / 2;
        mesh.rotation.z = (i / spec.arcs) * Math.PI * 2;
        grp.add(mesh);
      }
      this.scene.add(grp);
      this.orbitArcs.push({ group: grp, dir: spec.dir, speed: spec.speed });
    }
  }

  public setTheme(themeId: ThemeId): void {
    const cfg = THEME_BY_ID[themeId];
    if (!cfg) return;
    this.currentThemeId = themeId;
    const s = cfg.scene;

    this.scene.background = new THREE.Color(s.bg);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(s.fog);
    }
    this.renderer.toneMappingExposure = s.exposure;

    this.outerFloorMat.color.setHex(s.outerFloor);
    this.trimMat.color.setHex(s.trimColor);
    this.outerRailMat.color.setHex(s.outerRailColor);
    const arcAccent: Record<ThemeId, number> = {
      orbital: 0x475569,
      sandstone: 0x7c5c3e,
      obsidian: 0x60a5fa,
      cobalt: 0x38bdf8,
    };
    this.orbitArcMat.color.setHex(arcAccent[themeId] ?? 0x475569);
    this.orbitArcMat.opacity = themeId === 'obsidian' || themeId === 'cobalt' ? 0.56 : 0.44;

    this.sharedNodeMats.ceramic.color.setHex(s.ceramicColor);
    this.sharedNodeMats.darkGroove.color.setHex(s.darkGrooveColor);
    this.sharedNodeMats.brushedMetal.color.setHex(s.brushedMetalColor);

    this.hemiLight.color.setHex(s.hemiSky);
    this.hemiLight.groundColor.setHex(s.hemiGround);
    this.hemiLight.intensity = s.hemiIntensity;

    this.keyLight.color.setHex(s.keyColor);
    this.keyLight.intensity = s.keyIntensity;
    this.rimLight.color.setHex(s.rimColor);
    this.rimLight.intensity = s.rimIntensity;

    const nextFloorTex = createStageFloorTexture(
      {
        floorBase: s.floorBase,
        floorRingStroke: s.floorRingStroke,
        floorMajorTick: s.floorMajorTick,
        floorMinorTick: s.floorMinorTick,
        floorCrosshair: s.floorCrosshair,
        floorGrainDark: s.floorGrainDark,
      },
      this.maxAnisotropy,
    );
    if (this.customStageTex) {
      this.customStageTex.dispose();
    }
    this.customStageTex = nextFloorTex;
    this.stageMat.map = nextFloorTex;
    this.stageMat.needsUpdate = true;

    const plaquePalette = PLAQUE_PALETTES[themeId] || PLAQUE_PALETTES.orbital;
    for (const rig of this.nodeRigs.values()) {
      refreshRigPlaqueTheme(rig, this.maxAnisotropy, plaquePalette);
    }

    this.applySelectionsAndRunState();
  }

  private initPacketPool(count: number): void {
    const coreGeo = new THREE.CapsuleGeometry(0.09, 0.22, 6, 12);
    coreGeo.rotateX(Math.PI / 2);
    const ringGeo = new THREE.TorusGeometry(0.14, 0.022, 8, 16);

    for (let i = 0; i < count; i += 1) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2563eb,
        emissive: 0x2563eb,
        emissiveIntensity: 1.3,
        roughness: 0.2,
        metalness: 0.4,
      });
      const mesh = new THREE.Group();
      mesh.add(new THREE.Mesh(coreGeo, mat));
      const halo = new THREE.Mesh(ringGeo, mat);
      mesh.add(halo);
      mesh.visible = false;
      this.packetsGroup.add(mesh);

      this.packetPool.push({
        edgeId: '',
        targetNodeId: '',
        t: 0,
        speed: 0.85,
        mesh,
        mat,
        active: false,
      });
    }
  }

  public spawnPacket(edgeId: string, colorHex = 0x2563eb): void {
    const edgeRig = this.edgeRigs.get(edgeId);
    if (!edgeRig) return;
    const slot = this.packetPool.find((p) => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.edgeId = edgeId;
    slot.targetNodeId = edgeRig.targetId;
    slot.t = 0;
    slot.speed = 0.68 + Math.random() * 0.22;
    slot.mat.color.setHex(colorHex);
    slot.mat.emissive.setHex(colorHex);
    slot.mesh.visible = true;
  }

  private computeEdgeCurve(sourceRig: NodeRig, targetRig: NodeRig): THREE.CatmullRomCurve3 {
    const sp = sourceRig.group.position;
    const tp = targetRig.group.position;
    const dx = tp.x - sp.x;
    const dz = tp.z - sp.z;
    const dist = Math.hypot(dx, dz) || 1;
    const ux = dx / dist;
    const uz = dz / dist;

    const start = new THREE.Vector3(sp.x + ux * 1.04, 0.56, sp.z + uz * 1.04);
    const end = new THREE.Vector3(tp.x - ux * 1.04, 0.56, tp.z - uz * 1.04);
    const lift = Math.min(2.1, 0.72 + dist * 0.085);
    const mid = new THREE.Vector3(
      (start.x + end.x) * 0.5,
      Math.max(start.y, end.y) + lift,
      (start.z + end.z) * 0.5,
    );

    const ctrl1 = new THREE.Vector3().lerpVectors(start, mid, 0.55);
    ctrl1.y = Math.max(ctrl1.y, 0.85);
    const ctrl2 = new THREE.Vector3().lerpVectors(mid, end, 0.45);
    ctrl2.y = Math.max(ctrl2.y, 0.85);

    return new THREE.CatmullRomCurve3([start, ctrl1, mid, ctrl2, end]);
  }

  private rebuildEdgeMesh(edge: WorkflowEdge): void {
    const existing = this.edgeRigs.get(edge.id);
    if (existing) {
      this.edgesGroup.remove(existing.tube, existing.collar, existing.hitTube);
      existing.dispose();
      this.edgeRigs.delete(edge.id);
    }

    const src = this.nodeRigs.get(edge.sourceId);
    const dst = this.nodeRigs.get(edge.targetId);
    if (!src || !dst) return;

    const curve = this.computeEdgeCurve(src, dst);
    const tubeGeo = new THREE.TubeGeometry(curve, 36, 0.052, 10, false);
    const isConditional = edge.conditionType !== 'always';
    const tubeMat = new THREE.MeshStandardMaterial({
      color: isConditional ? 0xc2924c : 0x94a3b8,
      roughness: 0.34,
      metalness: 0.72,
      transparent: true,
      opacity: 0.92,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    tube.castShadow = !this.isSoftwareGl;
    this.edgesGroup.add(tube);

    const midPoint = curve.getPoint(0.5);
    const midTangent = curve.getTangent(0.5);
    const collarGeo = new THREE.TorusGeometry(0.115, 0.028, 10, 20);
    const collarMat = new THREE.MeshStandardMaterial({
      color: isConditional ? 0xd97706 : 0xc5cdd8,
      roughness: 0.25,
      metalness: 0.86,
    });
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.copy(midPoint);
    _quat.setFromUnitVectors(_up, midTangent);
    collar.quaternion.copy(_quat);
    collar.rotateX(Math.PI / 2);
    this.edgesGroup.add(collar);

    const hitGeo = new THREE.TubeGeometry(curve, 20, 0.28, 8, false);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitTube = new THREE.Mesh(hitGeo, hitMat);
    hitTube.layers.set(1);
    hitTube.userData = { kind: 'edge', id: edge.id };
    this.edgesGroup.add(hitTube);

    this.edgeRigs.set(edge.id, {
      id: edge.id,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      curve,
      tube,
      tubeMat,
      collar,
      collarMat,
      hitTube,
      conditionType: edge.conditionType,
      dispose: () => {
        tubeGeo.dispose();
        tubeMat.dispose();
        collarGeo.dispose();
        collarMat.dispose();
        hitGeo.dispose();
        hitMat.dispose();
      },
    });
  }

  public syncWorkflow(workflow: Workflow): void {
    const sig = `${workflow.id}|${workflow.nodes.map((n) => `${n.id}:${n.type}:${n.label}:${n.providerId}`).join(',')}|${workflow.edges.map((e) => `${e.id}:${e.sourceId}-${e.targetId}:${e.conditionType}`).join(',')}`;

    if (sig !== this.workflowSig) {
      this.workflowSig = sig;
      const keepNodeIds = new Set(workflow.nodes.map((n) => n.id));
      for (const [id, rig] of this.nodeRigs.entries()) {
        if (!keepNodeIds.has(id)) {
          this.nodesGroup.remove(rig.group);
          rig.dispose();
          this.nodeRigs.delete(id);
          this.removeNodeLabelEl(id);
        }
      }

      for (const node of workflow.nodes) {
        const existing = this.nodeRigs.get(node.id);
        if (!existing || existing.type !== node.type) {
          if (existing) {
            this.nodesGroup.remove(existing.group);
            existing.dispose();
            this.removeNodeLabelEl(node.id);
          }
          const plaquePalette = PLAQUE_PALETTES[this.currentThemeId] || PLAQUE_PALETTES.orbital;
          const next = buildNodeRig(node, this.sharedNodeMats, this.maxAnisotropy, plaquePalette);
          this.nodeRigs.set(node.id, next);
          this.nodesGroup.add(next.group);
          this.createNodeLabelEl(node.id);
        } else {
          existing.targetPos.set(node.position.x, 0, node.position.z);
          const plaquePalette = PLAQUE_PALETTES[this.currentThemeId] || PLAQUE_PALETTES.orbital;
          refreshNodeLabel(existing, node, this.maxAnisotropy, plaquePalette);
        }
      }

      const keepEdgeIds = new Set(workflow.edges.map((e) => e.id));
      for (const [id, er] of this.edgeRigs.entries()) {
        if (!keepEdgeIds.has(id)) {
          this.edgesGroup.remove(er.tube, er.collar, er.hitTube);
          er.dispose();
          this.edgeRigs.delete(id);
        }
      }

      for (const edge of workflow.edges) {
        this.rebuildEdgeMesh(edge);
      }
    } else {
      // Smoothly update target positions (e.g. Auto Arrange)
      for (const node of workflow.nodes) {
        const rig = this.nodeRigs.get(node.id);
        if (rig && this.draggingNodeId !== node.id) {
          rig.targetPos.set(node.position.x, 0, node.position.z);
        }
      }
    }

    this.applySelectionsAndRunState();
  }

  public syncSelection(nodeId: string | null, edgeId: string | null): void {
    this.selectedNodeId = nodeId;
    this.selectedEdgeId = edgeId;
    this.applySelectionsAndRunState();
  }

  public syncRun(run: WorkflowRun | null): void {
    this.currentRun = run;
    this.applySelectionsAndRunState();
  }

  private createNodeLabelEl(nodeId: string): void {
    this.removeNodeLabelEl(nodeId);
    const root = document.createElement('button');
    root.type = 'button';
    root.className = 'orbital-node-card';
    root.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onSelectNode(nodeId);
    });

    const accent = document.createElement('span');
    accent.className = 'orbital-node-card__accent';

    const body = document.createElement('span');
    body.className = 'orbital-node-card__body';

    const topRow = document.createElement('span');
    topRow.className = 'orbital-node-card__row';

    const title = document.createElement('span');
    title.className = 'orbital-node-card__title';

    const status = document.createElement('span');
    status.className = 'orbital-node-card__status';

    topRow.append(title, status);

    const bottomRow = document.createElement('span');
    bottomRow.className = 'orbital-node-card__row';

    const role = document.createElement('span');
    role.className = 'orbital-node-card__role';

    const tokens = document.createElement('span');
    tokens.className = 'orbital-node-card__tokens';

    bottomRow.append(role, tokens);
    body.append(topRow, bottomRow);
    root.append(accent, body);
    this.labelLayer.appendChild(root);

    this.nodeLabelEls.set(nodeId, { root, accent, title, status, role, tokens });
  }

  private removeNodeLabelEl(nodeId: string): void {
    const entry = this.nodeLabelEls.get(nodeId);
    if (entry) {
      entry.root.remove();
      this.nodeLabelEls.delete(nodeId);
    }
  }

  private applySelectionsAndRunState(): void {
    for (const [id, rig] of this.nodeRigs.entries()) {
      const isSelected = id === this.selectedNodeId;
      rig.selectionRing.visible = isSelected;
      const nodeState = this.currentRun?.nodeStates[id];
      const status: NodeRunStatus = nodeState?.status || 'idle';
      applyNodeStatusVisual(rig, status);

      const labelEl = this.nodeLabelEls.get(id);
      if (labelEl) {
        const payload = getNodeLabelPayload(rig, nodeState);
        labelEl.root.dataset.selected = isSelected ? 'true' : 'false';
        labelEl.root.dataset.active = payload.isActive ? 'true' : 'false';
        labelEl.root.dataset.status = payload.status;
        labelEl.root.style.setProperty(
          '--node-accent',
          payload.isActive ? `var(--node-status-${payload.status})` : payload.accentHex,
        );
        if (payload.sig !== rig.billboardSig) {
          rig.billboardSig = payload.sig;
          labelEl.title.textContent = payload.title;
          labelEl.status.textContent = payload.statusLabel;
          labelEl.role.textContent = payload.roleText;
          labelEl.tokens.textContent = payload.tokensText;
          labelEl.tokens.title = payload.tokensTitle;
        }
      }
    }

    for (const [id, er] of this.edgeRigs.entries()) {
      const es: EdgeRunState['status'] = this.currentRun?.edgeStates[id]?.status || 'idle';
      const style = EDGE_STATUS_STYLES[es] || EDGE_STATUS_STYLES.idle;
      const isSelected = id === this.selectedEdgeId;
      const isConditional = er.conditionType !== 'always';

      er.tubeMat.color.setHex(
        isSelected ? 0x2563eb : es === 'idle' && isConditional ? 0xc2924c : style.color,
      );
      er.tubeMat.emissive.setHex(isSelected ? 0x2563eb : style.emissive);
      er.tubeMat.emissiveIntensity = isSelected ? 0.8 : style.emissiveIntensity;
      er.tubeMat.opacity = isSelected ? 1.0 : style.opacity;
      er.collarMat.color.setHex(isSelected ? 0x2563eb : isConditional ? 0xd97706 : 0xc5cdd8);
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    if (preset === 'overview') {
      _camGoalPos.set(0, 12.2, 18.8);
      _camGoalTarget.set(0, 0.85, 0);
    } else if (preset === 'top') {
      _camGoalPos.set(0, 23.5, 0.5);
      _camGoalTarget.set(0, 0, 0);
    } else if (preset === 'front') {
      _camGoalPos.set(0, 4.4, 21.0);
      _camGoalTarget.set(0, 1.1, 0);
    } else if (preset === 'focus' && this.selectedNodeId) {
      const rig = this.nodeRigs.get(this.selectedNodeId);
      if (rig) {
        _camGoalTarget.set(rig.group.position.x, 1.05, rig.group.position.z);
        _camGoalPos.set(rig.group.position.x + 2.8, 4.6, rig.group.position.z + 6.4);
      } else {
        return;
      }
    } else {
      return;
    }
    this.camTransitionActive = true;
  }

  private getPointerIntersects(clientX: number, clientY: number): THREE.Intersection[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_pointer, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const rig of this.nodeRigs.values()) targets.push(rig.hitProxy);
    for (const er of this.edgeRigs.values()) targets.push(er.hitTube);
    return this.raycaster.intersectObjects(targets, false);
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    const hits = this.getPointerIntersects(e.clientX, e.clientY);
    if (hits.length > 0 && hits[0].object.userData.kind === 'node') {
      const nodeId = String(hits[0].object.userData.id);
      const rig = this.nodeRigs.get(nodeId);
      if (rig) {
        this.raycaster.ray.intersectPlane(_dragPlane, _dragHit);
        _dragOffset.copy(rig.group.position).sub(_dragHit);
        this.draggingNodeId = nodeId;
        this.controls.enabled = false;
      }
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.draggingNodeId) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(_pointer, this.camera);
      if (this.raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
        const rig = this.nodeRigs.get(this.draggingNodeId);
        if (rig) {
          const nx = THREE.MathUtils.clamp(_dragHit.x + _dragOffset.x, -12.8, 12.8);
          const nz = THREE.MathUtils.clamp(_dragHit.z + _dragOffset.z, -12.8, 12.8);
          rig.group.position.set(nx, 0, nz);
          rig.targetPos.set(nx, 0, nz);
          this.rebuildConnectedEdges(this.draggingNodeId);
        }
      }
      return;
    }

    const now = performance.now();
    if (now - this.lastHoverCheck < 45) return;
    this.lastHoverCheck = now;
    const hits = this.getPointerIntersects(e.clientX, e.clientY);
    this.renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
  };

  private onPointerUp = (e: PointerEvent) => {
    const moveDist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);

    if (this.draggingNodeId) {
      const id = this.draggingNodeId;
      const rig = this.nodeRigs.get(id);
      this.draggingNodeId = null;
      this.controls.enabled = true;
      if (rig && moveDist > 5) {
        this.callbacks.onMoveNodeEnd(id, {
          x: Number(rig.group.position.x.toFixed(2)),
          z: Number(rig.group.position.z.toFixed(2)),
        });
        return;
      }
    }

    if (moveDist <= 5) {
      const hits = this.getPointerIntersects(e.clientX, e.clientY);
      if (hits.length > 0) {
        const { kind, id } = hits[0].object.userData as { kind?: string; id?: string };
        if (kind === 'node' && id) {
          this.callbacks.onSelectNode(id);
          return;
        }
        if (kind === 'edge' && id) {
          this.callbacks.onSelectEdge(id);
          return;
        }
      }
      this.callbacks.onSelectNode(null);
    }
  };

  private rebuildConnectedEdges(nodeId: string): void {
    for (const er of this.edgeRigs.values()) {
      if (er.sourceId === nodeId || er.targetId === nodeId) {
        const src = this.nodeRigs.get(er.sourceId);
        const dst = this.nodeRigs.get(er.targetId);
        if (!src || !dst) continue;
        const curve = this.computeEdgeCurve(src, dst);
        er.curve = curve;

        er.tube.geometry.dispose();
        er.tube.geometry = new THREE.TubeGeometry(curve, 36, 0.052, 10, false);

        er.hitTube.geometry.dispose();
        er.hitTube.geometry = new THREE.TubeGeometry(curve, 20, 0.28, 8, false);

        const mid = curve.getPoint(0.5);
        const tan = curve.getTangent(0.5);
        er.collar.position.copy(mid);
        _quat.setFromUnitVectors(_up, tan);
        er.collar.quaternion.copy(_quat);
        er.collar.rotateX(Math.PI / 2);
      }
    }
  }

  private onContextLostEvent = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };

  private onContextRestoredEvent = () => {
    this.callbacks.onContextLost(false);
  };

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('webglcontextlost', this.onContextLostEvent);
    el.addEventListener('webglcontextrestored', this.onContextRestoredEvent);
  }

  private handleResize(): void {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.08);
    this.lastTime = now;
    this.elapsed += dt;

    // 0. Smooth alternating CW / CCW glide for the minimal orbital arc rings
    for (const arc of this.orbitArcs) {
      arc.group.rotation.y += arc.dir * arc.speed * dt;
    }

    // 1. Smoothly damp node movements & idle rotor motion
    const dampFactor = 1 - Math.exp(-8.5 * dt);
    for (const rig of this.nodeRigs.values()) {
      const moved =
        Math.abs(rig.group.position.x - rig.targetPos.x) > 0.005 ||
        Math.abs(rig.group.position.z - rig.targetPos.z) > 0.005;
      if (moved && this.draggingNodeId !== rig.id) {
        rig.group.position.x += (rig.targetPos.x - rig.group.position.x) * dampFactor;
        rig.group.position.z += (rig.targetPos.z - rig.group.position.z) * dampFactor;
        this.rebuildConnectedEdges(rig.id);
      }

      const status = this.currentRun?.nodeStates[rig.id]?.status || 'idle';
      const spinSpeed = status === 'running' ? 1.85 : status === 'completed' ? 0.35 : 0.22;
      rig.coreGroup.rotation.y += spinSpeed * dt;
      for (const ring of rig.counterRings) {
        ring.mesh.rotation.y += ring.dir * spinSpeed * ring.speedMul * dt;
      }
      rig.coreGroup.position.y = 1.18 + Math.sin(this.elapsed * (status === 'running' ? 3.0 : 1.1) + rig.targetPos.x) * (status === 'running' ? 0.045 : 0.018);

      // Arrival ripple animation
      if (rig.rippleAge < 1.2) {
        rig.rippleAge += dt;
        const p = Math.min(rig.rippleAge / 1.2, 1);
        const s = 1 + p * 0.95;
        rig.rippleMesh.scale.set(s, s, 1);
        rig.rippleMat.opacity = (1 - p) * 0.55;
      } else {
        rig.rippleMat.opacity = 0;
      }
    }

    // 2. Subtle ambient packet circulation along idle or traversed edges
    this.ambientPacketTimer += dt;
    if (this.ambientPacketTimer > 1.45 && this.edgeRigs.size > 0) {
      this.ambientPacketTimer = 0;
      const edgeIds = Array.from(this.edgeRigs.keys());
      const activeIds = edgeIds.filter((id) => {
        const es = this.currentRun?.edgeStates[id]?.status;
        return es === 'traversed' || es === 'active' || es === 'evaluating';
      });
      const pool = activeIds.length > 0 ? activeIds : edgeIds;
      const chosenId = pool[Math.floor(Math.random() * pool.length)];
      const chosenStatus = this.currentRun?.edgeStates[chosenId]?.status;
      if (chosenStatus !== 'skipped') {
        const packetColor =
          chosenStatus === 'traversed'
            ? 0x059669
            : chosenStatus === 'evaluating'
              ? 0xd97706
              : 0x2563eb;
        this.spawnPacket(chosenId, packetColor);
      }
    }

    // 3. Advance traveling 3D data packets along exact Catmull-Rom curves
    for (const packet of this.packetPool) {
      if (!packet.active) continue;
      const er = this.edgeRigs.get(packet.edgeId);
      if (!er) {
        packet.active = false;
        packet.mesh.visible = false;
        continue;
      }
      packet.t += packet.speed * dt;
      if (packet.t >= 1) {
        packet.active = false;
        packet.mesh.visible = false;
        const dstRig = this.nodeRigs.get(packet.targetNodeId);
        if (dstRig) {
          dstRig.rippleMat.color.copy(packet.mat.color);
          dstRig.rippleAge = 0;
        }
        continue;
      }
      er.curve.getPoint(packet.t, _vA);
      er.curve.getPoint(Math.min(packet.t + 0.02, 1), _vB);
      packet.mesh.position.copy(_vA);
      _vDir.subVectors(_vB, _vA).normalize();
      _vMid.copy(_vA).add(_vDir);
      packet.mesh.lookAt(_vMid);
    }

    // 4. Smoothly damp camera preset transitions
    if (this.camTransitionActive) {
      const k = 1 - Math.exp(-5.2 * dt);
      this.camera.position.lerp(_camGoalPos, k);
      this.controls.target.lerp(_camGoalTarget, k);
      if (
        this.camera.position.distanceTo(_camGoalPos) < 0.05 &&
        this.controls.target.distanceTo(_camGoalTarget) < 0.05
      ) {
        this.camera.position.copy(_camGoalPos);
        this.controls.target.copy(_camGoalTarget);
        this.camTransitionActive = false;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // 5. Project crisp native HTML labels above every 3D station (zero WebGL blur)
    const vw = this.container.clientWidth;
    const vh = this.container.clientHeight;
    for (const [id, rig] of this.nodeRigs.entries()) {
      const entry = this.nodeLabelEls.get(id);
      if (!entry) continue;
      _vA.set(rig.group.position.x, 2.42, rig.group.position.z);
      _vA.project(this.camera);
      if (_vA.z < -1 || _vA.z > 1) {
        entry.root.style.visibility = 'hidden';
        continue;
      }
      const sx = Math.round((_vA.x * 0.5 + 0.5) * vw);
      const sy = Math.round((-_vA.y * 0.5 + 0.5) * vh);
      entry.root.style.visibility = 'visible';
      entry.root.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
      entry.root.style.zIndex = String(Math.round((1 - _vA.z) * 100));
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('webglcontextlost', this.onContextLostEvent);
    el.removeEventListener('webglcontextrestored', this.onContextRestoredEvent);

    for (const rig of this.nodeRigs.values()) rig.dispose();
    for (const er of this.edgeRigs.values()) er.dispose();
    this.nodeRigs.clear();
    this.edgeRigs.clear();
    for (const entry of this.nodeLabelEls.values()) entry.root.remove();
    this.nodeLabelEls.clear();
    if (this.labelLayer.parentElement === this.container) {
      this.container.removeChild(this.labelLayer);
    }

    if (this.customStageTex) {
      this.customStageTex.dispose();
      this.customStageTex = null;
    }
    const disposedGeos = new Set<THREE.BufferGeometry>();
    for (const arc of this.orbitArcs) {
      arc.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
      });
    }
    this.orbitArcs = [];
    this.orbitArcMat?.dispose();
    this.textures.dispose();
    this.sharedNodeMats.dispose();
    this.controls.dispose();
    this.renderer.dispose();

    if (el.parentElement === this.container) {
      this.container.removeChild(el);
    }
  }
}
