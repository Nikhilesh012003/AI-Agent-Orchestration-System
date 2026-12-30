import * as THREE from 'three';

export interface StudioTextures {
  brushedAlbedo: THREE.CanvasTexture;
  brushedBump: THREE.CanvasTexture;
  brushedRoughness: THREE.CanvasTexture;
  stageFloor: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

export function createStudioTextures(maxAnisotropy: number): StudioTextures {
  // 1. Brushed aluminum albedo (SRGB)
  const brushedCanvas = document.createElement('canvas');
  brushedCanvas.width = 512;
  brushedCanvas.height = 512;
  const bCtx = brushedCanvas.getContext('2d')!;
  bCtx.fillStyle = '#c8d0da';
  bCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 1) {
    const shade = 192 + Math.floor(Math.sin(y * 0.41) * 7 + (Math.random() - 0.5) * 14);
    bCtx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 9})`;
    bCtx.fillRect(0, y, 512, 1);
  }
  const brushedAlbedo = configureTexture(brushedCanvas, THREE.SRGBColorSpace, maxAnisotropy, 2, 1);

  // 2. Brushed aluminum bump (linear)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bmCtx = bumpCanvas.getContext('2d')!;
  bmCtx.fillStyle = '#808080';
  bmCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 1) {
    const v = 110 + Math.floor((Math.random() - 0.5) * 52 + Math.sin(y * 0.7) * 12);
    bmCtx.fillStyle = `rgb(${v},${v},${v})`;
    bmCtx.fillRect(0, y, 512, 1);
  }
  const brushedBump = configureTexture(bumpCanvas, THREE.NoColorSpace, maxAnisotropy, 2, 1);

  // 3. Brushed aluminum roughness (linear)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 512;
  roughCanvas.height = 512;
  const rCtx = roughCanvas.getContext('2d')!;
  rCtx.fillStyle = '#404040';
  rCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 1) {
    const v = 46 + Math.floor(Math.random() * 44);
    rCtx.fillStyle = `rgb(${v},${v},${v})`;
    rCtx.fillRect(0, y, 512, 1);
  }
  const brushedRoughness = configureTexture(roughCanvas, THREE.NoColorSpace, maxAnisotropy, 2, 1);

  const stageFloor = createStageFloorTexture(
    {
      floorBase: '#e7ecf2',
      floorRingStroke: 'rgba(71, 85, 105, 0.16)',
      floorMajorTick: 'rgba(30, 41, 59, 0.25)',
      floorMinorTick: 'rgba(71, 85, 105, 0.13)',
      floorCrosshair: 'rgba(71, 85, 105, 0.10)',
      floorGrainDark: true,
    },
    maxAnisotropy,
  );

  // 5. Soft radial contact shadow
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;
  const sCtx = shadowCanvas.getContext('2d')!;
  const grad = sCtx.createRadialGradient(128, 128, 18, 128, 128, 120);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  sCtx.fillStyle = grad;
  sCtx.fillRect(0, 0, 256, 256);
  const contactShadow = new THREE.CanvasTexture(shadowCanvas);
  contactShadow.colorSpace = THREE.NoColorSpace;
  contactShadow.needsUpdate = true;

  return {
    brushedAlbedo,
    brushedBump,
    brushedRoughness,
    stageFloor,
    contactShadow,
    dispose: () => {
      brushedAlbedo.dispose();
      brushedBump.dispose();
      brushedRoughness.dispose();
      stageFloor.dispose();
      contactShadow.dispose();
    },
  };
}

export interface PlaquePalette {
  bg: string;
  border: string;
  title: string;
  subtitle: string;
}

export const DEFAULT_PLAQUE_PALETTE: PlaquePalette = {
  bg: '#f5f7fa',
  border: 'rgba(15, 23, 42, 0.16)',
  title: '#0f172a',
  subtitle: '#475569',
};

export function createNodeLabelTexture(
  title: string,
  subtitle: string,
  accentHex: string,
  maxAnisotropy: number,
  palette: PlaquePalette = DEFAULT_PLAQUE_PALETTE,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 296;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);

  ctx.clearRect(0, 0, 512, 148);
  ctx.fillStyle = palette.bg;
  ctx.beginPath();
  ctx.roundRect(4, 4, 504, 140, 18);
  ctx.fill();

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Crisp top accent rule
  ctx.fillStyle = accentHex;
  ctx.beginPath();
  ctx.roundRect(28, 22, 56, 7, 4);
  ctx.fill();

  ctx.fillStyle = palette.title;
  ctx.font = '700 38px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  const safeTitle = title.length > 20 ? `${title.slice(0, 19)}…` : title;
  ctx.fillText(safeTitle, 28, 42);

  ctx.fillStyle = palette.subtitle;
  ctx.font = '500 22px "DM Sans", system-ui, sans-serif';
  const safeSub = subtitle.length > 32 ? `${subtitle.slice(0, 31)}…` : subtitle;
  ctx.fillText(safeSub, 28, 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createStageFloorTexture(
  palette: {
    floorBase: string;
    floorRingStroke: string;
    floorMajorTick: string;
    floorMinorTick: string;
    floorCrosshair: string;
    floorGrainDark: boolean;
  },
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const floorCanvas = document.createElement('canvas');
  floorCanvas.width = 1024;
  floorCanvas.height = 1024;
  const fCtx = floorCanvas.getContext('2d')!;
  fCtx.fillStyle = palette.floorBase;
  fCtx.fillRect(0, 0, 1024, 1024);

  for (let i = 0; i < 6500; i += 1) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    const a = 0.014 + Math.random() * 0.02;
    fCtx.fillStyle =
      Math.random() > 0.5
        ? palette.floorGrainDark
          ? `rgba(15,23,42,${a})`
          : `rgba(255,255,255,${a})`
        : palette.floorGrainDark
          ? `rgba(255,255,255,${a})`
          : `rgba(15,23,42,${a})`;
    fCtx.fillRect(x, y, 2, 2);
  }

  const cx = 512;
  const cy = 512;
  fCtx.strokeStyle = palette.floorRingStroke;
  fCtx.lineWidth = 1.5;
  for (const r of [110, 210, 310, 410, 470]) {
    fCtx.beginPath();
    fCtx.arc(cx, cy, r, 0, Math.PI * 2);
    fCtx.stroke();
  }

  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 30 === 0;
    const r0 = isMajor ? 452 : 462;
    const r1 = 470;
    fCtx.strokeStyle = isMajor ? palette.floorMajorTick : palette.floorMinorTick;
    fCtx.lineWidth = isMajor ? 2 : 1;
    fCtx.beginPath();
    fCtx.moveTo(cx + Math.cos(rad) * r0, cy + Math.sin(rad) * r0);
    fCtx.lineTo(cx + Math.cos(rad) * r1, cy + Math.sin(rad) * r1);
    fCtx.stroke();
  }

  fCtx.strokeStyle = palette.floorCrosshair;
  fCtx.lineWidth = 1;
  fCtx.beginPath();
  fCtx.moveTo(42, cy);
  fCtx.lineTo(982, cy);
  fCtx.moveTo(cx, 42);
  fCtx.lineTo(cx, 982);
  fCtx.stroke();

  const stageFloor = configureTexture(floorCanvas, THREE.SRGBColorSpace, maxAnisotropy, 1, 1);
  stageFloor.wrapS = THREE.ClampToEdgeWrapping;
  stageFloor.wrapT = THREE.ClampToEdgeWrapping;
  return stageFloor;
}

export function createStageBillboardTexture(params: {
  title: string;
  roleLabel: string;
  statusLabel: string;
  statusColor: string;
  accentHex: string;
  tokensText: string;
  isActive: boolean;
  darkMode?: boolean;
  maxAnisotropy: number;
}): THREE.CanvasTexture {
  const {
    title,
    roleLabel,
    statusLabel,
    statusColor,
    accentHex,
    tokensText,
    isActive,
    darkMode = false,
    maxAnisotropy,
  } = params;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 136;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 512, 136);

  // Crisp studio card adapted for light or dark theme
  ctx.fillStyle = darkMode
    ? isActive
      ? '#162235'
      : 'rgba(18, 28, 44, 0.94)'
    : isActive
      ? '#ffffff'
      : 'rgba(248, 250, 252, 0.94)';
  ctx.beginPath();
  ctx.roundRect(6, 6, 500, 124, 16);
  ctx.fill();

  ctx.strokeStyle = isActive
    ? statusColor
    : darkMode
      ? 'rgba(148, 163, 184, 0.34)'
      : 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = isActive ? 4 : 2.5;
  ctx.stroke();

  // Left accent bar
  ctx.fillStyle = isActive ? statusColor : accentHex;
  ctx.beginPath();
  ctx.roundRect(18, 22, 8, 92, 4);
  ctx.fill();

  // Top line: title + status label
  ctx.fillStyle = darkMode ? '#f1f5f9' : '#0f172a';
  ctx.font = '700 30px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  const safeTitle = title.length > 16 ? `${title.slice(0, 15)}…` : title;
  ctx.fillText(safeTitle, 40, 22);

  ctx.fillStyle = statusColor;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(statusLabel, 488, 27);

  // Divider
  ctx.strokeStyle = darkMode ? 'rgba(148, 163, 184, 0.18)' : 'rgba(15, 23, 42, 0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, 72);
  ctx.lineTo(488, 72);
  ctx.stroke();

  // Bottom line: role/model on left, exact tokens on right
  ctx.fillStyle = darkMode ? '#cbd5e1' : '#475569';
  ctx.font = '500 21px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  const safeRole = roleLabel.length > 22 ? `${roleLabel.slice(0, 21)}…` : roleLabel;
  ctx.fillText(safeRole, 40, 86);

  ctx.fillStyle = tokensText ? (darkMode ? '#f8fafc' : '#0f172a') : '#94a3b8';
  ctx.font = '600 21px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(tokensText || '0 tok', 488, 86);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

