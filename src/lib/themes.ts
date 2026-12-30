export type ThemeId = 'orbital' | 'obsidian' | 'sandstone' | 'cobalt';

export interface StudioThemeConfig {
  id: ThemeId;
  label: string;
  description: string;
  swatch: string;
  dark: boolean;
  scene: {
    bg: number;
    fog: number;
    outerFloor: number;
    floorBase: string;
    floorRingStroke: string;
    floorMajorTick: string;
    floorMinorTick: string;
    floorCrosshair: string;
    floorGrainDark: boolean;
    trimColor: number;
    outerRailColor: number;
    ceramicColor: number;
    darkGrooveColor: number;
    brushedMetalColor: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    keyColor: number;
    keyIntensity: number;
    rimColor: number;
    rimIntensity: number;
    exposure: number;
  };
}

export const STUDIO_THEMES: StudioThemeConfig[] = [
  {
    id: 'orbital',
    label: 'Orbital Studio',
    description: 'Bright porcelain & brushed aluminum',
    swatch: '#E4E9F0',
    dark: false,
    scene: {
      bg: 0xe4e9f0,
      fog: 0xdce3ec,
      outerFloor: 0xe2e8f0,
      floorBase: '#e7ecf2',
      floorRingStroke: 'rgba(71, 85, 105, 0.16)',
      floorMajorTick: 'rgba(30, 41, 59, 0.25)',
      floorMinorTick: 'rgba(71, 85, 105, 0.13)',
      floorCrosshair: 'rgba(71, 85, 105, 0.10)',
      floorGrainDark: true,
      trimColor: 0xc5cdd8,
      outerRailColor: 0xb6c0ce,
      ceramicColor: 0xf4f6f9,
      darkGrooveColor: 0x334155,
      brushedMetalColor: 0xd5dce4,
      hemiSky: 0xcbe0f7,
      hemiGround: 0x8f99a8,
      hemiIntensity: 1.18,
      keyColor: 0xfff4e0,
      keyIntensity: 2.05,
      rimColor: 0xd2e4ff,
      rimIntensity: 0.9,
      exposure: 1.08,
    },
  },
  {
    id: 'obsidian',
    label: 'Obsidian Control',
    description: 'Deep graphite command room',
    swatch: '#0F141D',
    dark: true,
    scene: {
      bg: 0x0d121a,
      fog: 0x0d121a,
      outerFloor: 0x101620,
      floorBase: '#141b27',
      floorRingStroke: 'rgba(148, 163, 184, 0.20)',
      floorMajorTick: 'rgba(203, 213, 225, 0.30)',
      floorMinorTick: 'rgba(148, 163, 184, 0.14)',
      floorCrosshair: 'rgba(148, 163, 184, 0.10)',
      floorGrainDark: false,
      trimColor: 0x475569,
      outerRailColor: 0x334155,
      ceramicColor: 0x263142,
      darkGrooveColor: 0x0f172a,
      brushedMetalColor: 0x7c8aa0,
      hemiSky: 0x8ab4f8,
      hemiGround: 0x0f172a,
      hemiIntensity: 0.9,
      keyColor: 0xeef2ff,
      keyIntensity: 1.9,
      rimColor: 0x60a5fa,
      rimIntensity: 1.15,
      exposure: 1.18,
    },
  },
  {
    id: 'sandstone',
    label: 'Warm Sandstone',
    description: 'Calm travertine drafting studio',
    swatch: '#EAE2D3',
    dark: false,
    scene: {
      bg: 0xede6da,
      fog: 0xe4dccd,
      outerFloor: 0xe8e0d2,
      floorBase: '#efe8db',
      floorRingStroke: 'rgba(120, 92, 62, 0.18)',
      floorMajorTick: 'rgba(92, 68, 46, 0.28)',
      floorMinorTick: 'rgba(120, 92, 62, 0.14)',
      floorCrosshair: 'rgba(120, 92, 62, 0.12)',
      floorGrainDark: true,
      trimColor: 0xc2b29c,
      outerRailColor: 0xb5a48d,
      ceramicColor: 0xf7f2e8,
      darkGrooveColor: 0x574838,
      brushedMetalColor: 0xd9cfbe,
      hemiSky: 0xfff3de,
      hemiGround: 0xa18e76,
      hemiIntensity: 1.2,
      keyColor: 0xffe8c2,
      keyIntensity: 2.1,
      rimColor: 0xe0d6c5,
      rimIntensity: 0.85,
      exposure: 1.04,
    },
  },
  {
    id: 'cobalt',
    label: 'Arctic Cobalt',
    description: 'Crisp slate-blue telemetry bay',
    swatch: '#102038',
    dark: true,
    scene: {
      bg: 0x0c192c,
      fog: 0x0c192c,
      outerFloor: 0x0f1f36,
      floorBase: '#132640',
      floorRingStroke: 'rgba(125, 211, 252, 0.22)',
      floorMajorTick: 'rgba(186, 230, 253, 0.34)',
      floorMinorTick: 'rgba(125, 211, 252, 0.15)',
      floorCrosshair: 'rgba(125, 211, 252, 0.12)',
      floorGrainDark: false,
      trimColor: 0x3b5b82,
      outerRailColor: 0x2a4d75,
      ceramicColor: 0x1e3554,
      darkGrooveColor: 0x0b1626,
      brushedMetalColor: 0x7da4cc,
      hemiSky: 0x7dd3fc,
      hemiGround: 0x0b192c,
      hemiIntensity: 0.96,
      keyColor: 0xe0f2fe,
      keyIntensity: 1.88,
      rimColor: 0x38bdf8,
      rimIntensity: 1.2,
      exposure: 1.18,
    },
  },
];

export const THEME_BY_ID: Record<ThemeId, StudioThemeConfig> = {
  orbital: STUDIO_THEMES[0],
  obsidian: STUDIO_THEMES[1],
  sandstone: STUDIO_THEMES[2],
  cobalt: STUDIO_THEMES[3],
};

export function isValidThemeId(val: unknown): val is ThemeId {
  return val === 'orbital' || val === 'obsidian' || val === 'sandstone' || val === 'cobalt';
}
