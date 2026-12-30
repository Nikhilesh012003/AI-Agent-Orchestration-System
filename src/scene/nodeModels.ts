import * as THREE from 'three';
import type { AgentNode, NodeRunState, NodeRunStatus, NodeType } from '../types/workflow';
import {
  createNodeLabelTexture,
  DEFAULT_PLAQUE_PALETTE,
  type PlaquePalette,
  type StudioTextures,
} from './textures';

export const NODE_ACCENT_HEX: Record<NodeType, string> = {
  input: '#2563eb',
  agent: '#3b82f6',
  router: '#d97706',
  critic: '#4f46e5',
  approval: '#b45309',
  output: '#059669',
};

export const NODE_TYPE_LABELS: Record<NodeType, string> = {
  input: 'Input Station',
  agent: 'Agent Node',
  router: 'Router Gate',
  critic: 'Critic Node',
  approval: 'Approval Gate',
  output: 'Output Node',
};

const STATUS_COLORS: Record<NodeRunStatus, { color: number; emissive: number; intensity: number }> = {
  idle: { color: 0x94a3b8, emissive: 0x334155, intensity: 0.1 },
  queued: { color: 0x60a5fa, emissive: 0x2563eb, intensity: 0.45 },
  running: { color: 0x3b82f6, emissive: 0x2563eb, intensity: 1.55 },
  awaiting_approval: { color: 0xf59e0b, emissive: 0xd97706, intensity: 1.45 },
  completed: { color: 0x10b981, emissive: 0x059669, intensity: 0.9 },
  skipped: { color: 0xcbd5e1, emissive: 0x64748b, intensity: 0.05 },
  failed: { color: 0xef4444, emissive: 0xdc2626, intensity: 1.4 },
};

export interface NodeRig {
  id: string;
  type: NodeType;
  group: THREE.Group;
  coreGroup: THREE.Group;
  counterRings: Array<{ mesh: THREE.Object3D; dir: 1 | -1; speedMul: number }>;
  statusRingMat: THREE.MeshStandardMaterial;
  selectionRing: THREE.Mesh;
  labelMat: THREE.MeshStandardMaterial;
  labelTex: THREE.CanvasTexture;
  billboardSig: string;
  displayLabel: string;
  displayProvider: string;
  hitProxy: THREE.Mesh;
  rippleMesh: THREE.Mesh;
  rippleMat: THREE.MeshBasicMaterial;
  rippleAge: number;
  targetPos: THREE.Vector3;
  dispose: () => void;
}

export interface SharedNodeMaterials {
  ceramic: THREE.MeshStandardMaterial;
  darkGroove: THREE.MeshStandardMaterial;
  brushedMetal: THREE.MeshStandardMaterial;
  glassDome: THREE.MeshPhysicalMaterial;
  socketMetal: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export function createSharedNodeMaterials(
  textures: StudioTextures,
  isSoftwareGl: boolean,
): SharedNodeMaterials {
  const ceramic = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.76,
    metalness: 0.04,
  });

  const darkGroove = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.56,
    metalness: 0.38,
  });

  const brushedMetal = new THREE.MeshStandardMaterial({
    color: 0xd5dce4,
    map: textures.brushedAlbedo,
    bumpMap: textures.brushedBump,
    bumpScale: 0.012,
    roughnessMap: textures.brushedRoughness,
    roughness: 0.28,
    metalness: 0.9,
  });

  const socketMetal = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.32,
    metalness: 0.85,
  });

  const glassDome = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.08,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    ior: 1.52,
    thickness: 0.35,
    transmission: isSoftwareGl ? 0 : 0.78,
    transparent: true,
    opacity: isSoftwareGl ? 0.24 : 0.92,
    depthWrite: false,
    envMapIntensity: 1.15,
  });

  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
  });

  return {
    ceramic,
    darkGroove,
    brushedMetal,
    glassDome,
    socketMetal,
    shadowMat,
    dispose: () => {
      ceramic.dispose();
      darkGroove.dispose();
      brushedMetal.dispose();
      glassDome.dispose();
      socketMetal.dispose();
      shadowMat.dispose();
    },
  };
}

function buildCoreSculpture(
  type: NodeType,
  accentMat: THREE.MeshStandardMaterial,
  shared: SharedNodeMaterials,
): {
  core: THREE.Group;
  counterRings: Array<{ mesh: THREE.Object3D; dir: 1 | -1; speedMul: number }>;
} {
  const core = new THREE.Group();
  const counterRings: Array<{ mesh: THREE.Object3D; dir: 1 | -1; speedMul: number }> = [];

  if (type === 'input') {
    const profile = [
      new THREE.Vector2(0.01, -0.34),
      new THREE.Vector2(0.32, -0.28),
      new THREE.Vector2(0.24, -0.05),
      new THREE.Vector2(0.16, 0.22),
      new THREE.Vector2(0.24, 0.34),
      new THREE.Vector2(0.01, 0.38),
    ];
    const spindle = new THREE.Mesh(new THREE.LatheGeometry(profile, 28), shared.brushedMetal);
    spindle.castShadow = true;
    core.add(spindle);

    const lensRing = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.042, 16, 36), accentMat);
    lensRing.rotation.x = Math.PI / 2;
    lensRing.position.y = 0.08;
    core.add(lensRing);
  } else if (type === 'router') {
    const outerGimbal = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.032, 14, 36), shared.brushedMetal);
    outerGimbal.rotation.y = Math.PI / 4;
    core.add(outerGimbal);
    counterRings.push({ mesh: outerGimbal, dir: -1, speedMul: 1.0 });

    const innerGimbal = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.026, 12, 32), shared.darkGroove);
    innerGimbal.rotation.x = Math.PI / 2.6;
    core.add(innerGimbal);
    counterRings.push({ mesh: innerGimbal, dir: 1, speedMul: 1.55 });

    const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat);
    prism.castShadow = true;
    core.add(prism);
  } else if (type === 'critic') {
    const archGeo = new THREE.TorusGeometry(0.37, 0.036, 14, 36, Math.PI * 1.45);
    const archA = new THREE.Mesh(archGeo, shared.brushedMetal);
    archA.rotation.z = Math.PI * 0.22;
    core.add(archA);
    counterRings.push({ mesh: archA, dir: -1, speedMul: 1.1 });

    const archB = new THREE.Mesh(archGeo, shared.brushedMetal);
    archB.rotation.y = Math.PI / 2;
    archB.rotation.z = Math.PI * 0.22;
    core.add(archB);
    counterRings.push({ mesh: archB, dir: 1, speedMul: 1.45 });

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.09, 28), accentMat);
    disc.castShadow = true;
    core.add(disc);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 20), shared.darkGroove);
    core.add(hub);
  } else if (type === 'approval') {
    const pillarGeo = new THREE.BoxGeometry(0.11, 0.56, 0.18);
    const leftPillar = new THREE.Mesh(pillarGeo, shared.brushedMetal);
    leftPillar.position.set(-0.24, 0, 0);
    leftPillar.castShadow = true;
    core.add(leftPillar);

    const rightPillar = new THREE.Mesh(pillarGeo, shared.brushedMetal);
    rightPillar.position.set(0.24, 0, 0);
    rightPillar.castShadow = true;
    core.add(rightPillar);

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.11, 0.14), shared.darkGroove);
    crossBar.position.y = 0.24;
    core.add(crossBar);

    const latch = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.26, 24), accentMat);
    latch.rotation.z = Math.PI / 2;
    latch.position.y = -0.02;
    latch.castShadow = true;
    core.add(latch);
  } else if (type === 'output') {
    const dishPoints = [
      new THREE.Vector2(0.01, -0.22),
      new THREE.Vector2(0.2, -0.18),
      new THREE.Vector2(0.36, -0.02),
      new THREE.Vector2(0.43, 0.18),
      new THREE.Vector2(0.39, 0.21),
      new THREE.Vector2(0.18, -0.08),
      new THREE.Vector2(0.01, -0.12),
    ];
    const dish = new THREE.Mesh(new THREE.LatheGeometry(dishPoints, 32), shared.brushedMetal);
    dish.castShadow = true;
    core.add(dish);

    const emitter = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), accentMat);
    emitter.position.y = 0.2;
    core.add(emitter);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.032, 0.28, 12), shared.darkGroove);
    mast.position.y = 0.02;
    core.add(mast);
  } else {
    // Agent: stacked precision beveled stator/rotor rings + central capsule
    const capsule = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.34, 8, 20), shared.brushedMetal);
    capsule.castShadow = true;
    core.add(capsule);

    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.032, 12, 32), accentMat);
    r1.rotation.x = Math.PI / 2;
    r1.position.y = 0.14;
    core.add(r1);
    counterRings.push({ mesh: r1, dir: -1, speedMul: 1.0 });

    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.028, 12, 32), shared.darkGroove);
    r2.rotation.x = Math.PI / 2.2;
    r2.position.y = -0.02;
    core.add(r2);
    counterRings.push({ mesh: r2, dir: 1, speedMul: 1.45 });

    const r3 = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.024, 12, 28), shared.brushedMetal);
    r3.rotation.x = Math.PI / 2;
    r3.position.y = -0.18;
    core.add(r3);
  }

  return { core, counterRings };
}

export function buildNodeRig(
  node: AgentNode,
  shared: SharedNodeMaterials,
  maxAnisotropy: number,
  plaquePalette: PlaquePalette = DEFAULT_PLAQUE_PALETTE,
): NodeRig {
  const group = new THREE.Group();
  group.position.set(node.position.x, 0, node.position.z);

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  // 1. Soft radial contact shadow flush on stage floor
  const shadowGeo = new THREE.PlaneGeometry(3.2, 3.2);
  ownedGeos.push(shadowGeo);
  const shadow = new THREE.Mesh(shadowGeo, shared.shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  group.add(shadow);

  // 2. Stepped matte ceramic plinth (LatheGeometry with chamfered silhouette)
  const plinthPoints = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(1.18, 0),
    new THREE.Vector2(1.16, 0.12),
    new THREE.Vector2(1.06, 0.22),
    new THREE.Vector2(1.02, 0.34),
    new THREE.Vector2(0.92, 0.38),
    new THREE.Vector2(0.01, 0.38),
  ];
  const plinthGeo = new THREE.LatheGeometry(plinthPoints, 36);
  ownedGeos.push(plinthGeo);
  const plinth = new THREE.Mesh(plinthGeo, shared.ceramic);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 3. Recessed dark groove band
  const grooveGeo = new THREE.CylinderGeometry(0.95, 0.99, 0.09, 36);
  ownedGeos.push(grooveGeo);
  const groove = new THREE.Mesh(grooveGeo, shared.darkGroove);
  groove.position.y = 0.42;
  groove.castShadow = true;
  group.add(groove);

  // 4. Brushed aluminum machined collar
  const collarGeo = new THREE.CylinderGeometry(0.92, 0.96, 0.16, 36);
  ownedGeos.push(collarGeo);
  const collar = new THREE.Mesh(collarGeo, shared.brushedMetal);
  collar.position.y = 0.54;
  collar.castShadow = true;
  collar.receiveShadow = true;
  group.add(collar);

  // 5. Four radial stabilizer fins anchored on the ceramic shoulder
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.22, 0);
  finShape.lineTo(0.14, 0.28);
  finShape.lineTo(0, 0.28);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
  });
  finGeo.translate(0, 0, -0.04);
  ownedGeos.push(finGeo);

  for (let i = 0; i < 4; i += 1) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const fin = new THREE.Mesh(finGeo, shared.brushedMetal);
    fin.position.set(Math.cos(angle) * 0.86, 0.34, Math.sin(angle) * 0.86);
    fin.rotation.y = -angle;
    fin.castShadow = true;
    group.add(fin);
  }

  // 6. Status telemetry ring (static crisp color shifts, zero flashing)
  const accentHex = NODE_ACCENT_HEX[node.type];
  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    roughness: 0.28,
    metalness: 0.65,
  });
  ownedMats.push(accentMat);

  const statusRingMat = new THREE.MeshStandardMaterial({
    color: STATUS_COLORS.idle.color,
    emissive: STATUS_COLORS.idle.emissive,
    emissiveIntensity: STATUS_COLORS.idle.intensity,
    roughness: 0.24,
    metalness: 0.4,
  });
  ownedMats.push(statusRingMat);

  const statusRingGeo = new THREE.TorusGeometry(0.935, 0.032, 12, 48);
  ownedGeos.push(statusRingGeo);
  const statusRing = new THREE.Mesh(statusRingGeo, statusRingMat);
  statusRing.rotation.x = Math.PI / 2;
  statusRing.position.y = 0.625;
  group.add(statusRing);

  // 7. Role-specific inner core sculpture
  const { core: coreGroup, counterRings } = buildCoreSculpture(node.type, accentMat, shared);
  coreGroup.position.y = 1.18;
  group.add(coreGroup);

  // 8. Outer optical glass dome (depthWrite false, explicit renderOrder)
  const domeGeo = new THREE.SphereGeometry(0.84, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.68);
  ownedGeos.push(domeGeo);
  const dome = new THREE.Mesh(domeGeo, shared.glassDome);
  dome.position.y = 1.14;
  dome.scale.y = 1.06;
  dome.renderOrder = 2;
  group.add(dome);

  // Glass base flange + machined crown finial
  const capRingGeo = new THREE.TorusGeometry(0.84, 0.028, 12, 40);
  ownedGeos.push(capRingGeo);
  const capRing = new THREE.Mesh(capRingGeo, shared.brushedMetal);
  capRing.rotation.x = Math.PI / 2;
  capRing.position.y = 0.66;
  group.add(capRing);

  const crownGeo = new THREE.CylinderGeometry(0.18, 0.26, 0.08, 24);
  ownedGeos.push(crownGeo);
  const crown = new THREE.Mesh(crownGeo, shared.brushedMetal);
  crown.position.y = 2.02;
  group.add(crown);

  // 9. Dual machined socket ports where curved orbital conduits plug in
  const portGeo = new THREE.CylinderGeometry(0.12, 0.14, 0.22, 16);
  portGeo.rotateZ(Math.PI / 2);
  ownedGeos.push(portGeo);
  const portLeft = new THREE.Mesh(portGeo, shared.socketMetal);
  portLeft.position.set(-1.02, 0.54, 0);
  group.add(portLeft);
  const portRight = new THREE.Mesh(portGeo, shared.socketMetal);
  portRight.position.set(1.02, 0.54, 0);
  group.add(portRight);

  // 10. Crisp angled base nameplate plaque
  const labelTex = createNodeLabelTexture(
    node.label,
    `${NODE_TYPE_LABELS[node.type]} · ${node.providerId}`,
    accentHex,
    maxAnisotropy,
    plaquePalette,
  );
  const labelMat = new THREE.MeshStandardMaterial({
    map: labelTex,
    roughness: 0.45,
    metalness: 0.08,
  });
  const plaqueGeo = new THREE.BoxGeometry(1.72, 0.5, 0.045);
  ownedGeos.push(plaqueGeo);
  const plaque = new THREE.Mesh(plaqueGeo, labelMat);
  plaque.position.set(0, 0.25, 1.32);
  plaque.rotation.x = -0.58;
  plaque.castShadow = true;
  group.add(plaque);

  // Selection halo ring (visible only when selected or connecting)
  const selGeo = new THREE.RingGeometry(1.36, 1.48, 56);
  ownedGeos.push(selGeo);
  const selMat = new THREE.MeshBasicMaterial({
    color: 0x2563eb,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  ownedMats.push(selMat);
  const selectionRing = new THREE.Mesh(selGeo, selMat);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.025;
  selectionRing.visible = false;
  group.add(selectionRing);

  // Arrival ripple ring (triggered when a data packet arrives)
  const rippleGeo = new THREE.RingGeometry(0.95, 1.12, 48);
  ownedGeos.push(rippleGeo);
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0x2563eb,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  ownedMats.push(rippleMat);
  const rippleMesh = new THREE.Mesh(rippleGeo, rippleMat);
  rippleMesh.rotation.x = -Math.PI / 2;
  rippleMesh.position.y = 0.03;
  group.add(rippleMesh);

  // Simplified invisible collision proxy on raycast layer 1 for effortless selection & dragging
  const proxyGeo = new THREE.CylinderGeometry(1.22, 1.26, 2.2, 16);
  ownedGeos.push(proxyGeo);
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  ownedMats.push(proxyMat);
  const hitProxy = new THREE.Mesh(proxyGeo, proxyMat);
  hitProxy.position.y = 1.1;
  hitProxy.layers.set(1);
  hitProxy.userData = { kind: 'node', id: node.id };
  group.add(hitProxy);

  return {
    id: node.id,
    type: node.type,
    group,
    coreGroup,
    counterRings,
    statusRingMat,
    selectionRing,
    labelMat,
    labelTex,
    billboardSig: '',
    displayLabel: node.label,
    displayProvider: node.providerId,
    hitProxy,
    rippleMesh,
    rippleMat,
    rippleAge: 99,
    targetPos: new THREE.Vector3(node.position.x, 0, node.position.z),
    dispose: () => {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      labelTex.dispose();
      labelMat.dispose();
      coreGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    },
  };
}

export function applyNodeStatusVisual(rig: NodeRig, status: NodeRunStatus): void {
  const cfg = STATUS_COLORS[status] || STATUS_COLORS.idle;
  rig.statusRingMat.color.setHex(cfg.color);
  rig.statusRingMat.emissive.setHex(cfg.emissive);
  rig.statusRingMat.emissiveIntensity = cfg.intensity;
}

export function refreshNodeLabel(
  rig: NodeRig,
  node: AgentNode,
  maxAnisotropy: number,
  plaquePalette: PlaquePalette = DEFAULT_PLAQUE_PALETTE,
): void {
  rig.displayLabel = node.label;
  rig.displayProvider = node.providerId;
  const nextTex = createNodeLabelTexture(
    node.label,
    `${NODE_TYPE_LABELS[node.type]} · ${node.providerId}`,
    NODE_ACCENT_HEX[node.type],
    maxAnisotropy,
    plaquePalette,
  );
  rig.labelTex.dispose();
  rig.labelTex = nextTex;
  rig.labelMat.map = nextTex;
  rig.labelMat.needsUpdate = true;
}

export function refreshRigPlaqueTheme(
  rig: NodeRig,
  maxAnisotropy: number,
  plaquePalette: PlaquePalette,
): void {
  const nextTex = createNodeLabelTexture(
    rig.displayLabel,
    `${NODE_TYPE_LABELS[rig.type]} · ${rig.displayProvider}`,
    NODE_ACCENT_HEX[rig.type],
    maxAnisotropy,
    plaquePalette,
  );
  rig.labelTex.dispose();
  rig.labelTex = nextTex;
  rig.labelMat.map = nextTex;
  rig.labelMat.needsUpdate = true;
}

export const BILLBOARD_STATUS_META: Record<
  NodeRunStatus,
  { label: string; color: string; active: boolean }
> = {
  idle: { label: 'READY', color: '#64748b', active: false },
  queued: { label: 'QUEUED', color: '#2563eb', active: false },
  running: { label: 'WORKING…', color: '#2563eb', active: true },
  awaiting_approval: { label: 'APPROVE', color: '#d97706', active: true },
  completed: { label: 'DONE', color: '#059669', active: false },
  skipped: { label: 'SKIPPED', color: '#94a3b8', active: false },
  failed: { label: 'FAILED', color: '#dc2626', active: true },
};

export function getNodeLabelPayload(rig: NodeRig, nodeState: NodeRunState | undefined) {
  const status: NodeRunStatus = nodeState?.status || 'idle';
  const inTok = nodeState?.usage?.inputTokens || 0;
  const outTok = nodeState?.usage?.outputTokens || 0;
  const provider = nodeState?.providerId || rig.displayProvider;
  const totalTok = inTok + outTok;
  const meta = BILLBOARD_STATUS_META[status] || BILLBOARD_STATUS_META.idle;
  return {
    sig: `${rig.displayLabel}|${provider}|${status}|${inTok}|${outTok}`,
    status,
    title: rig.displayLabel,
    roleText: `${NODE_TYPE_LABELS[rig.type]} · ${provider}`,
    statusLabel: meta.label,
    statusColor: meta.color,
    accentHex: NODE_ACCENT_HEX[rig.type],
    tokensText: totalTok > 0 ? `${totalTok.toLocaleString()} tok` : '0 tok',
    tokensTitle: `${inTok} in / ${outTok} out tokens`,
    isActive: meta.active,
  };
}
