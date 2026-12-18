import { maxTransitionDurationMs } from '../behavior';
import { isBuiltinPackId, isValidMemberId, isValidPackId } from '../catalog';
import type {
  ActionRegistration, Behavior, DeviceThemePreset, Handoff, HoldInterval, KeyframePoint, KeyframeTrack,
  PointerBehavior, PointerBinding, PointerBindingInput, PointerGestureKind, ReleaseSpec,
  TimelineBehavior, Trigger,
} from '../types';

const PACK_API_VERSION = 1;

const PACK_LIMITS = Object.freeze({
  maxArchiveBytes: 4 * 1024 * 1024,
  maxExtractedBytes: 16 * 1024 * 1024,
  maxManifestBytes: 64 * 1024,
  maxLayersPerMember: 128,
  maxShapesPerLayer: 128,
  maxPathCommandsPerMember: 20_000,
  maxHitAreasPerMember: 32,
  maxActionsPerMember: 64,
  maxTriggersPerAction: 8,
  maxBindingsPerAction: 32,
  maxTracksPerAction: 32,
  maxKeyframesPerTrack: 256,
  maxPaletteEntries: 64,
  maxStringLength: 120,
  maxCoordMagnitude: 10_000,
  maxScale: 20,
  maxJsonDepth: 16,
  maxMorphTargetsPerShape: 16,
  maxDeformersPerLayer: 16,
  maxDeformerPoints: 64,
  maxDeformerOffset: 200,
  maxPropsPerMember: 16,
  maxAccessoriesPerMember: 16,
  maxAccessoryVariants: 16,
  maxCustomAnchors: 16,
  maxTransitionDurationMs,
  maxTransitionFrames: 600,
  maxHoldIntervals: 16,
});

const SUPPORTED_LAYER_BUCKETS = Object.freeze(['behindDesk', 'front', 'overlay'] as const);
export type VectorLayerBucket = (typeof SUPPORTED_LAYER_BUCKETS)[number];

const SUPPORTED_BEHAVIOR_PROPS = Object.freeze([
  'x', 'y', 'rotationDeg', 'scaleX', 'scaleY', 'opacity',
] as const);
type BehaviorTargetProperty = (typeof SUPPORTED_BEHAVIOR_PROPS)[number];

const SUPPORTED_POINTER_INPUTS = Object.freeze([
  'drag.dx', 'drag.dy', 'drag.distance',
] as const);

const SUPPORTED_GESTURES = Object.freeze(['click', 'hold', 'drag'] as const);
const SUPPORTED_EASINGS = Object.freeze(['linear', 'easeOut', 'spring'] as const);

export type PathCommand =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

const SUPPORTED_PROP_BEHAVIOR_PROPS = Object.freeze([
  'x', 'y', 'rotationDeg', 'scaleX', 'scaleY', 'opacity', 'visible',
] as const);

export interface DeformerPointRef {
  readonly commandIndex: number;
  readonly coordIndex: number;
  readonly weightX?: number;
  readonly weightY?: number;
}

export interface LayerDeformer {
  readonly id: string;
  readonly shapeIndex: number;
  readonly maxOffset?: number;
  readonly points: readonly DeformerPointRef[];
}

export interface VectorShape {
  readonly commands: readonly PathCommand[];
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly fillRule?: 'nonzero' | 'evenodd';
  readonly lineCap?: 'butt' | 'round' | 'square';
  readonly lineJoin?: 'miter' | 'round' | 'bevel';
  readonly opacity?: number;
  readonly morphTargets?: Readonly<Record<string, readonly PathCommand[]>>;
}

export interface VectorLayer {
  readonly id: string;
  readonly z: VectorLayerBucket;
  readonly pivot?: readonly [number, number];
  readonly shapes: readonly VectorShape[];
  readonly deformers?: readonly LayerDeformer[];
}

export interface VectorPoint {
  readonly x: number;
  readonly y: number;
}

export interface VectorAnchors {
  readonly leftShoulder: VectorPoint;
  readonly rightShoulder: VectorPoint;
  readonly leftEye: VectorPoint;
  readonly rightEye: VectorPoint;
  readonly leftPalmOrigin: VectorPoint;
  readonly rightPalmOrigin: VectorPoint;
  readonly mouth?: VectorPoint;
  readonly custom?: Readonly<Record<string, VectorPoint>>;
}

export interface VectorProp {
  readonly id: string;
  readonly z: VectorLayerBucket;
  readonly anchor?: string;
  readonly pivot?: readonly [number, number];
  readonly defaultVisible?: boolean;
  readonly shapes: readonly VectorShape[];
}

export interface VectorAccessoryVariant {
  readonly id: string;
  readonly label: string;
  readonly swatch?: string;
  readonly palette?: Readonly<Record<string, string>>;
}

export interface VectorAccessory {
  readonly id: string;
  readonly label: string;
  readonly z: VectorLayerBucket;
  readonly anchor?: string;
  readonly layerId?: string;
  readonly pivot?: readonly [number, number];
  readonly defaultEnabled?: boolean;
  readonly defaultVariant?: string;
  readonly variants?: readonly VectorAccessoryVariant[];
  readonly shapes: readonly VectorShape[];
}

export interface VectorArms {
  readonly width: number;
  readonly maxReach: number;
  readonly fill: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly pawRadius?: number;
  readonly leftPawShapes?: readonly VectorShape[];
  readonly rightPawShapes?: readonly VectorShape[];
}

export interface VectorEyes {
  readonly radiusX: number;
  readonly radiusY: number;
  readonly color: string;
  readonly highlightColor?: string;
  readonly gazeRange?: number;
  readonly blinkIntervalMs?: number;
  readonly blinkDurationMs?: number;
}

export interface VectorHitArea {
  readonly id: string;
  readonly layerId?: string;
  readonly commands: readonly PathCommand[];
}

export interface VectorModelData {
  readonly viewBox: readonly [number, number, number, number];
  readonly seat: VectorPoint;
  readonly scale: number;
  readonly deviceTheme?: DeviceThemePreset;
  readonly palette: Readonly<Record<string, string>>;
  readonly layers: readonly VectorLayer[];
  readonly anchors: VectorAnchors;
  readonly arms: VectorArms;
  readonly eyes?: VectorEyes;
  readonly hitAreas?: readonly VectorHitArea[];
  readonly props?: readonly VectorProp[];
  readonly accessories?: readonly VectorAccessory[];
}

export interface PackManifestMember {
  readonly id: string;
  readonly name: string;
  readonly model: string;
  readonly actions?: readonly ActionRegistration[];
}

export interface PackManifest {
  readonly apiVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly members: readonly [PackManifestMember, PackManifestMember];
  readonly handoffs?: readonly Handoff[];
}

export interface VectorPackData {
  readonly manifest: PackManifest;
  readonly models: Readonly<Record<string, VectorModelData>>;
}

export type ValidationErrorCode =
  | 'ERR_INVALID_TYPE'
  | 'ERR_UNSUPPORTED_API_VERSION'
  | 'ERR_INVALID_PACK_ID'
  | 'ERR_RESERVED_PACK_ID'
  | 'ERR_INVALID_MEMBER_ID'
  | 'ERR_DUPLICATE_MEMBER_ID'
  | 'ERR_INVALID_MEMBER_COUNT'
  | 'ERR_INVALID_MODEL_PATH'
  | 'ERR_MISSING_MODEL'
  | 'ERR_INVALID_NUMBER'
  | 'ERR_OUT_OF_RANGE'
  | 'ERR_INVALID_COLOR'
  | 'ERR_UNKNOWN_PALETTE_COLOR'
  | 'ERR_DUPLICATE_ID'
  | 'ERR_INVALID_PATH_COMMAND'
  | 'ERR_EMPTY_CONTOUR'
  | 'ERR_LIMIT_EXCEEDED'
  | 'ERR_UNKNOWN_LAYER'
  | 'ERR_UNKNOWN_HIT_AREA'
  | 'ERR_UNSUPPORTED_PROPERTY'
  | 'ERR_INVALID_TRIGGER'
  | 'ERR_INVALID_BEHAVIOR'
  | 'ERR_UNSORTED_KEYFRAMES'
  | 'ERR_INVALID_HANDOFF'
  | 'ERR_MAX_DEPTH_EXCEEDED'
  | 'ERR_MORPH_TOPOLOGY_MISMATCH';

export interface ValidationIssue {
  readonly code: ValidationErrorCode;
  readonly field: string;
  readonly message: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const IDENT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const MODEL_PATH_PATTERN = /^characters\/[a-z0-9_-]+\.json$/;

const PATH_ARITY: Readonly<Record<string, number>> = Object.freeze({
  M: 2,
  L: 2,
  Q: 4,
  C: 6,
  Z: 0,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isCoord(value: unknown): value is number {
  return isFiniteNum(value) && Math.abs(value) <= PACK_LIMITS.maxCoordMagnitude;
}

function checkJsonDepth(value: unknown, maxDepth: number, depth = 0): boolean {
  if (depth > maxDepth) return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!checkJsonDepth(item, maxDepth, depth + 1)) return false;
    }
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      if (!checkJsonDepth(value[key], maxDepth, depth + 1)) return false;
    }
  }
  return true;
}

function validateNonEmptyString(
  issues: ValidationIssue[],
  value: unknown,
  field: string,
  maxLen: number = PACK_LIMITS.maxStringLength,
): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    issues.push({ code: 'ERR_INVALID_TYPE', field, message: 'Expected non-empty string' });
    return null;
  }
  if (value.length > maxLen) {
    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field, message: `String exceeds ${maxLen} characters` });
    return null;
  }
  return value;
}

function validatePoint(issues: ValidationIssue[], value: unknown, field: string): VectorPoint | null {
  if (!isRecord(value)) {
    issues.push({ code: 'ERR_INVALID_TYPE', field, message: 'Expected { x, y } point object' });
    return null;
  }
  if (!isCoord(value.x)) {
    issues.push({
      code: isFiniteNum(value.x) ? 'ERR_OUT_OF_RANGE' : 'ERR_INVALID_NUMBER',
      field: `${field}.x`,
      message: 'Coordinate out of bounds or non-finite',
    });
    return null;
  }
  if (!isCoord(value.y)) {
    issues.push({
      code: isFiniteNum(value.y) ? 'ERR_OUT_OF_RANGE' : 'ERR_INVALID_NUMBER',
      field: `${field}.y`,
      message: 'Coordinate out of bounds or non-finite',
    });
    return null;
  }
  return { x: value.x, y: value.y };
}

function validateColorRef(
  issues: ValidationIssue[],
  value: unknown,
  palette: Readonly<Record<string, string>>,
  field: string,
): string | null {
  if (typeof value !== 'string' || !value) {
    issues.push({ code: 'ERR_INVALID_COLOR', field, message: 'Expected hex color or palette reference' });
    return null;
  }
  if (value.startsWith('#')) {
    if (!HEX_COLOR_PATTERN.test(value)) {
      issues.push({ code: 'ERR_INVALID_COLOR', field, message: `Invalid hex color: ${value}` });
      return null;
    }
    return value;
  }
  if (!Object.prototype.hasOwnProperty.call(palette, value)) {
    issues.push({ code: 'ERR_UNKNOWN_PALETTE_COLOR', field, message: `Undefined palette reference: ${value}` });
    return null;
  }
  return value;
}

function validateCommands(
  issues: ValidationIssue[],
  value: unknown,
  field: string,
  commandBudget: { count: number },
): readonly PathCommand[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ code: 'ERR_EMPTY_CONTOUR', field, message: 'Path commands must be a non-empty array' });
    return null;
  }
  let hasDrawSegment = false;
  const out: PathCommand[] = [];
  for (let i = 0; i < value.length; i++) {
    commandBudget.count++;
    if (commandBudget.count > PACK_LIMITS.maxPathCommandsPerMember) {
      issues.push({
        code: 'ERR_LIMIT_EXCEEDED',
        field: `${field}[${i}]`,
        message: `Path command count exceeds limit (${PACK_LIMITS.maxPathCommandsPerMember})`,
      });
      return null;
    }
    const raw = value[i];
    if (!Array.isArray(raw) || raw.length === 0 || typeof raw[0] !== 'string') {
      issues.push({ code: 'ERR_INVALID_PATH_COMMAND', field: `${field}[${i}]`, message: 'Command must be a tuple [op, ...nums]' });
      return null;
    }
    const op = raw[0];
    if (!Object.prototype.hasOwnProperty.call(PATH_ARITY, op)) {
      issues.push({
        code: 'ERR_INVALID_PATH_COMMAND',
        field: `${field}[${i}][0]`,
        message: `Unsupported path command "${op}" (v1 allows M, L, Q, C, Z only)`,
      });
      return null;
    }
    const arity = PATH_ARITY[op];
    if (raw.length !== arity + 1) {
      issues.push({
        code: 'ERR_INVALID_PATH_COMMAND',
        field: `${field}[${i}]`,
        message: `Command "${op}" expects ${arity} numeric arguments, got ${raw.length - 1}`,
      });
      return null;
    }
    if (i === 0 && op !== 'M') {
      issues.push({ code: 'ERR_INVALID_PATH_COMMAND', field: `${field}[0]`, message: 'Path must start with "M"' });
      return null;
    }
    if (op === 'L' || op === 'Q' || op === 'C') hasDrawSegment = true;
    for (let arg = 1; arg < raw.length; arg++) {
      if (!isCoord(raw[arg])) {
        issues.push({
          code: isFiniteNum(raw[arg]) ? 'ERR_OUT_OF_RANGE' : 'ERR_INVALID_NUMBER',
          field: `${field}[${i}][${arg}]`,
          message: 'Path coordinate out of bounds or non-finite',
        });
        return null;
      }
    }
    out.push(raw as unknown as PathCommand);
  }
  if (!hasDrawSegment) {
    issues.push({ code: 'ERR_EMPTY_CONTOUR', field, message: 'Path must contain at least one L, Q, or C segment' });
    return null;
  }
  return out;
}

function validateShapes(
  issues: ValidationIssue[],
  rawShapes: unknown,
  palette: Readonly<Record<string, string>>,
  field: string,
  commandBudget: { count: number },
): readonly VectorShape[] | null {
  if (!Array.isArray(rawShapes) || rawShapes.length === 0) {
    issues.push({ code: 'ERR_EMPTY_CONTOUR', field, message: 'Shapes must be a non-empty array' });
    return null;
  }
  if (rawShapes.length > PACK_LIMITS.maxShapesPerLayer) {
    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field, message: `Shape count exceeds ${PACK_LIMITS.maxShapesPerLayer}` });
    return null;
  }
  const shapes: VectorShape[] = [];
  for (let i = 0; i < rawShapes.length; i++) {
    const sField = `${field}[${i}]`;
    const raw = rawShapes[i];
    if (!isRecord(raw)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: sField, message: 'Shape must be an object' });
      continue;
    }
    const commands = validateCommands(issues, raw.commands, `${sField}.commands`, commandBudget);
    const fill = raw.fill !== undefined ? validateColorRef(issues, raw.fill, palette, `${sField}.fill`) ?? undefined : undefined;
    const stroke = raw.stroke !== undefined ? validateColorRef(issues, raw.stroke, palette, `${sField}.stroke`) ?? undefined : undefined;
    if (!fill && !stroke && raw.fill === undefined && raw.stroke === undefined) {
      issues.push({ code: 'ERR_INVALID_COLOR', field: sField, message: 'Shape must define fill and/or stroke' });
    }
    let strokeWidth: number | undefined;
    if (raw.strokeWidth !== undefined) {
      if (!isFiniteNum(raw.strokeWidth) || raw.strokeWidth < 0 || raw.strokeWidth > 100) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${sField}.strokeWidth`, message: 'strokeWidth must be in [0, 100]' });
      } else {
        strokeWidth = raw.strokeWidth;
      }
    }
    let opacity: number | undefined;
    if (raw.opacity !== undefined) {
      if (!isFiniteNum(raw.opacity) || raw.opacity < 0 || raw.opacity > 1) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${sField}.opacity`, message: 'opacity must be in [0, 1]' });
      } else {
        opacity = raw.opacity;
      }
    }
    let morphTargets: Record<string, readonly PathCommand[]> | undefined;
    if (raw.morphTargets !== undefined && commands) {
      const mField = `${sField}.morphTargets`;
      if (!isRecord(raw.morphTargets)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: mField, message: 'morphTargets must be an object mapping name -> commands' });
      } else {
        const names = Object.keys(raw.morphTargets);
        if (names.length > PACK_LIMITS.maxMorphTargetsPerShape) {
          issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: mField, message: `morphTargets exceeds ${PACK_LIMITS.maxMorphTargetsPerShape}` });
        } else {
          morphTargets = {};
          for (const mName of names) {
            if (!IDENT_PATTERN.test(mName)) {
              issues.push({ code: 'ERR_INVALID_TYPE', field: `${mField}.${mName}`, message: `Invalid morphTarget id "${mName}"` });
              continue;
            }
            const targetCmds = validateCommands(issues, raw.morphTargets[mName], `${mField}.${mName}`, commandBudget);
            if (!targetCmds) continue;
            // Enforce strict control-point topology pairing: identical length & identical opcode sequence.
            const topologyMatches = targetCmds.length === commands.length
              && targetCmds.every((cmd, idx) => cmd[0] === commands[idx][0]);
            if (!topologyMatches) {
              issues.push({
                code: 'ERR_MORPH_TOPOLOGY_MISMATCH',
                field: `${mField}.${mName}`,
                message: `morphTarget "${mName}" command topology does not match base shape commands`,
              });
              continue;
            }
            morphTargets[mName] = targetCmds;
          }
        }
      }
    }
    if (commands) {
      shapes.push({
        commands,
        fill,
        stroke,
        strokeWidth,
        fillRule: raw.fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
        lineCap: raw.lineCap === 'butt' || raw.lineCap === 'square' ? raw.lineCap : 'round',
        lineJoin: raw.lineJoin === 'miter' || raw.lineJoin === 'bevel' ? raw.lineJoin : 'round',
        opacity,
        morphTargets,
      });
    }
  }
  return shapes;
}

function validateVectorModel(raw: unknown, fieldPrefix = 'model'): ValidationResult<VectorModelData> {
  const issues: ValidationIssue[] = [];
  if (!checkJsonDepth(raw, PACK_LIMITS.maxJsonDepth)) {
    return {
      ok: false,
      issues: [{ code: 'ERR_MAX_DEPTH_EXCEEDED', field: fieldPrefix, message: `JSON depth exceeds ${PACK_LIMITS.maxJsonDepth}` }],
    };
  }
  if (!isRecord(raw)) {
    return { ok: false, issues: [{ code: 'ERR_INVALID_TYPE', field: fieldPrefix, message: 'Model must be an object' }] };
  }

  // viewBox
  let viewBox: readonly [number, number, number, number] = [0, 0, 240, 200];
  if (!Array.isArray(raw.viewBox) || raw.viewBox.length !== 4 || !raw.viewBox.every(isCoord)) {
    issues.push({ code: 'ERR_INVALID_TYPE', field: `${fieldPrefix}.viewBox`, message: 'viewBox must be [minX, minY, width, height] with valid coords' });
  } else if (raw.viewBox[2] <= 0 || raw.viewBox[3] <= 0) {
    issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${fieldPrefix}.viewBox`, message: 'viewBox width and height must be positive' });
  } else {
    viewBox = [raw.viewBox[0], raw.viewBox[1], raw.viewBox[2], raw.viewBox[3]];
  }

  // seat & scale
  const seat = validatePoint(issues, raw.seat, `${fieldPrefix}.seat`) ?? { x: 0, y: 0 };
  let scale = 1;
  if (!isFiniteNum(raw.scale) || raw.scale <= 0 || raw.scale > PACK_LIMITS.maxScale) {
    issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${fieldPrefix}.scale`, message: `scale must be in (0, ${PACK_LIMITS.maxScale}]` });
  } else {
    scale = raw.scale;
  }

  let deviceTheme: DeviceThemePreset | undefined;
  if (raw.deviceTheme !== undefined) {
    if (raw.deviceTheme === 'warm' || raw.deviceTheme === 'cool') {
      deviceTheme = raw.deviceTheme;
    } else {
      issues.push({ code: 'ERR_INVALID_TYPE', field: `${fieldPrefix}.deviceTheme`, message: 'deviceTheme must be "warm" or "cool"' });
    }
  }

  // palette
  const palette: Record<string, string> = {};
  if (!isRecord(raw.palette)) {
    issues.push({ code: 'ERR_INVALID_TYPE', field: `${fieldPrefix}.palette`, message: 'palette must be an object mapping token -> hex color' });
  } else {
    const keys = Object.keys(raw.palette);
    if (keys.length > PACK_LIMITS.maxPaletteEntries) {
      issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${fieldPrefix}.palette`, message: `palette exceeds ${PACK_LIMITS.maxPaletteEntries} entries` });
    }
    for (const key of keys) {
      const val = raw.palette[key];
      if (!IDENT_PATTERN.test(key)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: `${fieldPrefix}.palette.${key}`, message: 'Invalid palette key name' });
      } else if (typeof val !== 'string' || !HEX_COLOR_PATTERN.test(val)) {
        issues.push({ code: 'ERR_INVALID_COLOR', field: `${fieldPrefix}.palette.${key}`, message: 'Palette color must be hex (#RGB, #RRGGBB, or #RRGGBBAA)' });
      } else {
        palette[key] = val;
      }
    }
  }

  const commandBudget = { count: 0 };

  // layers
  const layers: VectorLayer[] = [];
  const layerIds = new Set<string>();
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) {
    issues.push({ code: 'ERR_EMPTY_CONTOUR', field: `${fieldPrefix}.layers`, message: 'layers must be a non-empty array' });
  } else if (raw.layers.length > PACK_LIMITS.maxLayersPerMember) {
    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${fieldPrefix}.layers`, message: `layers exceeds ${PACK_LIMITS.maxLayersPerMember}` });
  } else {
    for (let i = 0; i < raw.layers.length; i++) {
      const lField = `${fieldPrefix}.layers[${i}]`;
      const rawLayer = raw.layers[i];
      if (!isRecord(rawLayer)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: lField, message: 'Layer must be an object' });
        continue;
      }
      const id = typeof rawLayer.id === 'string' && IDENT_PATTERN.test(rawLayer.id) ? rawLayer.id : null;
      if (!id) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: `${lField}.id`, message: 'Invalid layer id' });
        continue;
      }
      if (layerIds.has(id)) {
        issues.push({ code: 'ERR_DUPLICATE_ID', field: `${lField}.id`, message: `Duplicate layer id "${id}"` });
        continue;
      }
      layerIds.add(id);

      const z = rawLayer.z as VectorLayerBucket;
      if (!SUPPORTED_LAYER_BUCKETS.includes(z)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: `${lField}.z`, message: `Layer z must be one of ${SUPPORTED_LAYER_BUCKETS.join(', ')}` });
      }

      let pivot: readonly [number, number] | undefined;
      if (rawLayer.pivot !== undefined) {
        if (!Array.isArray(rawLayer.pivot) || rawLayer.pivot.length !== 2 || !isCoord(rawLayer.pivot[0]) || !isCoord(rawLayer.pivot[1])) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${lField}.pivot`, message: 'pivot must be [x, y] finite coords' });
        } else {
          pivot = [rawLayer.pivot[0], rawLayer.pivot[1]];
        }
      }

      const shapes = validateShapes(issues, rawLayer.shapes, palette, `${lField}.shapes`, commandBudget);
      let deformers: LayerDeformer[] | undefined;
      if (rawLayer.deformers !== undefined && shapes) {
        const dField = `${lField}.deformers`;
        if (!Array.isArray(rawLayer.deformers)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: dField, message: 'deformers must be an array' });
        } else if (rawLayer.deformers.length > PACK_LIMITS.maxDeformersPerLayer) {
          issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: dField, message: `deformers exceeds ${PACK_LIMITS.maxDeformersPerLayer}` });
        } else {
          deformers = [];
          const seenDeformerIds = new Set<string>();
          for (let di = 0; di < rawLayer.deformers.length; di++) {
            const itemField = `${dField}[${di}]`;
            const rawD = rawLayer.deformers[di];
            if (!isRecord(rawD)) {
              issues.push({ code: 'ERR_INVALID_TYPE', field: itemField, message: 'deformer must be an object' });
              continue;
            }
            const dId = typeof rawD.id === 'string' && IDENT_PATTERN.test(rawD.id) ? rawD.id : null;
            if (!dId) {
              issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.id`, message: 'Invalid deformer id' });
              continue;
            }
            if (seenDeformerIds.has(dId)) {
              issues.push({ code: 'ERR_DUPLICATE_ID', field: `${itemField}.id`, message: `Duplicate deformer id "${dId}"` });
              continue;
            }
            seenDeformerIds.add(dId);
            const shapeIndex = typeof rawD.shapeIndex === 'number' && Number.isInteger(rawD.shapeIndex) ? rawD.shapeIndex : -1;
            if (shapeIndex < 0 || shapeIndex >= shapes.length) {
              issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${itemField}.shapeIndex`, message: `shapeIndex out of bounds for layer "${id}"` });
              continue;
            }
            let maxOffset: number | undefined;
            if (rawD.maxOffset !== undefined) {
              if (!isFiniteNum(rawD.maxOffset) || rawD.maxOffset <= 0 || rawD.maxOffset > PACK_LIMITS.maxDeformerOffset) {
                issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${itemField}.maxOffset`, message: `maxOffset must be in (0, ${PACK_LIMITS.maxDeformerOffset}]` });
                continue;
              }
              maxOffset = rawD.maxOffset;
            }
            if (!Array.isArray(rawD.points) || rawD.points.length === 0 || rawD.points.length > PACK_LIMITS.maxDeformerPoints) {
              issues.push({
                code: !Array.isArray(rawD.points) || rawD.points.length === 0 ? 'ERR_INVALID_TYPE' : 'ERR_LIMIT_EXCEEDED',
                field: `${itemField}.points`,
                message: `deformer points must have 1..${PACK_LIMITS.maxDeformerPoints} entries`,
              });
              continue;
            }
            const targetCmds = shapes[shapeIndex].commands;
            const points: DeformerPointRef[] = [];
            for (let pi = 0; pi < rawD.points.length; pi++) {
              const pField = `${itemField}.points[${pi}]`;
              const rp = rawD.points[pi];
              if (!isRecord(rp)) {
                issues.push({ code: 'ERR_INVALID_TYPE', field: pField, message: 'deformer point must be an object' });
                continue;
              }
              const ci = typeof rp.commandIndex === 'number' && Number.isInteger(rp.commandIndex) ? rp.commandIndex : -1;
              const coordIdx = typeof rp.coordIndex === 'number' && Number.isInteger(rp.coordIndex) ? rp.coordIndex : -1;
              if (ci < 0 || ci >= targetCmds.length) {
                issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${pField}.commandIndex`, message: 'commandIndex out of range' });
                continue;
              }
              const pairCount = Math.floor((targetCmds[ci].length - 1) / 2);
              if (coordIdx < 0 || coordIdx >= pairCount) {
                issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${pField}.coordIndex`, message: `coordIndex out of range for ${targetCmds[ci][0]} command` });
                continue;
              }
              const wx = rp.weightX !== undefined ? rp.weightX : 1;
              const wy = rp.weightY !== undefined ? rp.weightY : 1;
              if (!isFiniteNum(wx) || Math.abs(wx) > 4 || !isFiniteNum(wy) || Math.abs(wy) > 4) {
                issues.push({ code: 'ERR_OUT_OF_RANGE', field: pField, message: 'weightX/weightY must be finite in [-4, 4]' });
                continue;
              }
              points.push({ commandIndex: ci, coordIndex: coordIdx, weightX: wx, weightY: wy });
            }
            if (points.length > 0) {
              deformers.push({ id: dId, shapeIndex, maxOffset, points });
            }
          }
        }
      }
      if (shapes && SUPPORTED_LAYER_BUCKETS.includes(z)) {
        layers.push({ id, z, pivot, shapes, deformers });
      }
    }
  }

  // anchors
  const anchorField = `${fieldPrefix}.anchors`;
  let anchors: VectorAnchors = {
    leftShoulder: { x: 0, y: 0 },
    rightShoulder: { x: 0, y: 0 },
    leftEye: { x: 0, y: 0 },
    rightEye: { x: 0, y: 0 },
    leftPalmOrigin: { x: 0, y: 0 },
    rightPalmOrigin: { x: 0, y: 0 },
  };
  if (!isRecord(raw.anchors)) {
    issues.push({ code: 'ERR_INVALID_TYPE', field: anchorField, message: 'anchors must be an object' });
  } else {
    const ls = validatePoint(issues, raw.anchors.leftShoulder, `${anchorField}.leftShoulder`);
    const rs = validatePoint(issues, raw.anchors.rightShoulder, `${anchorField}.rightShoulder`);
    const le = validatePoint(issues, raw.anchors.leftEye, `${anchorField}.leftEye`);
    const re = validatePoint(issues, raw.anchors.rightEye, `${anchorField}.rightEye`);
    const lp = validatePoint(issues, raw.anchors.leftPalmOrigin, `${anchorField}.leftPalmOrigin`);
    const rp = validatePoint(issues, raw.anchors.rightPalmOrigin, `${anchorField}.rightPalmOrigin`);
    const mouth = raw.anchors.mouth !== undefined
      ? validatePoint(issues, raw.anchors.mouth, `${anchorField}.mouth`) ?? undefined
      : undefined;
    let custom: Record<string, VectorPoint> | undefined;
    if (raw.anchors.custom !== undefined) {
      const cField = `${anchorField}.custom`;
      if (!isRecord(raw.anchors.custom)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: cField, message: 'anchors.custom must be an object' });
      } else {
        const keys = Object.keys(raw.anchors.custom);
        if (keys.length > PACK_LIMITS.maxCustomAnchors) {
          issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: cField, message: `anchors.custom exceeds ${PACK_LIMITS.maxCustomAnchors}` });
        } else {
          custom = {};
          for (const key of keys) {
            if (!IDENT_PATTERN.test(key)) {
              issues.push({ code: 'ERR_INVALID_TYPE', field: `${cField}.${key}`, message: `Invalid custom anchor id "${key}"` });
              continue;
            }
            const pt = validatePoint(issues, raw.anchors.custom[key], `${cField}.${key}`);
            if (pt) custom[key] = pt;
          }
        }
      }
    }
    if (ls && rs && le && re && lp && rp) {
      anchors = { leftShoulder: ls, rightShoulder: rs, leftEye: le, rightEye: re, leftPalmOrigin: lp, rightPalmOrigin: rp, mouth, custom };
    }
  }

  // arms
  const armsField = `${fieldPrefix}.arms`;
  let arms: VectorArms = { width: 12, maxReach: 160, fill: '#ffffff' };
  if (!isRecord(raw.arms)) {
    issues.push({ code: 'ERR_INVALID_TYPE', field: armsField, message: 'arms must be an object' });
  } else {
    const widthOk = isFiniteNum(raw.arms.width) && raw.arms.width > 0 && raw.arms.width <= 120;
    if (!widthOk) issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${armsField}.width`, message: 'arms.width must be in (0, 120]' });
    const reachOk = isFiniteNum(raw.arms.maxReach) && raw.arms.maxReach > 0 && raw.arms.maxReach <= 600;
    if (!reachOk) issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${armsField}.maxReach`, message: 'arms.maxReach must be in (0, 600]' });
    const fill = validateColorRef(issues, raw.arms.fill, palette, `${armsField}.fill`);
    const stroke = raw.arms.stroke !== undefined
      ? validateColorRef(issues, raw.arms.stroke, palette, `${armsField}.stroke`) ?? undefined
      : undefined;
    let strokeWidth: number | undefined;
    if (raw.arms.strokeWidth !== undefined) {
      if (!isFiniteNum(raw.arms.strokeWidth) || raw.arms.strokeWidth < 0 || raw.arms.strokeWidth > 40) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${armsField}.strokeWidth`, message: 'arms.strokeWidth must be in [0, 40]' });
      } else {
        strokeWidth = raw.arms.strokeWidth;
      }
    }
    let pawRadius: number | undefined;
    if (raw.arms.pawRadius !== undefined) {
      if (!isFiniteNum(raw.arms.pawRadius) || raw.arms.pawRadius <= 0 || raw.arms.pawRadius > 80) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${armsField}.pawRadius`, message: 'arms.pawRadius must be in (0, 80]' });
      } else {
        pawRadius = raw.arms.pawRadius;
      }
    }
    const leftPawShapes = raw.arms.leftPawShapes !== undefined
      ? validateShapes(issues, raw.arms.leftPawShapes, palette, `${armsField}.leftPawShapes`, commandBudget) ?? undefined
      : undefined;
    const rightPawShapes = raw.arms.rightPawShapes !== undefined
      ? validateShapes(issues, raw.arms.rightPawShapes, palette, `${armsField}.rightPawShapes`, commandBudget) ?? undefined
      : undefined;
    if (widthOk && reachOk && fill) {
      arms = {
        width: raw.arms.width as number,
        maxReach: raw.arms.maxReach as number,
        fill,
        stroke,
        strokeWidth,
        pawRadius,
        leftPawShapes,
        rightPawShapes,
      };
    }
  }

  // eyes (optional override)
  let eyes: VectorEyes | undefined;
  if (raw.eyes !== undefined) {
    const eField = `${fieldPrefix}.eyes`;
    if (!isRecord(raw.eyes)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: eField, message: 'eyes must be an object' });
    } else {
      const rxOk = isFiniteNum(raw.eyes.radiusX) && raw.eyes.radiusX > 0 && raw.eyes.radiusX <= 40;
      const ryOk = isFiniteNum(raw.eyes.radiusY) && raw.eyes.radiusY > 0 && raw.eyes.radiusY <= 40;
      if (!rxOk) issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${eField}.radiusX`, message: 'radiusX must be in (0, 40]' });
      if (!ryOk) issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${eField}.radiusY`, message: 'radiusY must be in (0, 40]' });
      const color = validateColorRef(issues, raw.eyes.color, palette, `${eField}.color`);
      const highlightColor = raw.eyes.highlightColor !== undefined
        ? validateColorRef(issues, raw.eyes.highlightColor, palette, `${eField}.highlightColor`) ?? undefined
        : undefined;
      if (rxOk && ryOk && color) {
        eyes = {
          radiusX: raw.eyes.radiusX as number,
          radiusY: raw.eyes.radiusY as number,
          color,
          highlightColor,
          gazeRange: isFiniteNum(raw.eyes.gazeRange) ? Math.max(0, Math.min(20, raw.eyes.gazeRange)) : undefined,
          blinkIntervalMs: isFiniteNum(raw.eyes.blinkIntervalMs) ? Math.max(500, raw.eyes.blinkIntervalMs) : undefined,
          blinkDurationMs: isFiniteNum(raw.eyes.blinkDurationMs) ? Math.max(40, Math.min(600, raw.eyes.blinkDurationMs)) : undefined,
        };
      }
    }
  }

  // hitAreas (optional)
  const hitAreas: VectorHitArea[] = [];
  if (raw.hitAreas !== undefined) {
    const hField = `${fieldPrefix}.hitAreas`;
    if (!Array.isArray(raw.hitAreas)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: hField, message: 'hitAreas must be an array' });
    } else if (raw.hitAreas.length > PACK_LIMITS.maxHitAreasPerMember) {
      issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: hField, message: `hitAreas exceeds ${PACK_LIMITS.maxHitAreasPerMember}` });
    } else {
      const seenHitIds = new Set<string>();
      for (let i = 0; i < raw.hitAreas.length; i++) {
        const itemField = `${hField}[${i}]`;
        const item = raw.hitAreas[i];
        if (!isRecord(item)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: itemField, message: 'hitArea must be an object' });
          continue;
        }
        const id = typeof item.id === 'string' && IDENT_PATTERN.test(item.id) ? item.id : null;
        if (!id) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.id`, message: 'Invalid hitArea id' });
          continue;
        }
        if (seenHitIds.has(id)) {
          issues.push({ code: 'ERR_DUPLICATE_ID', field: `${itemField}.id`, message: `Duplicate hitArea id "${id}"` });
          continue;
        }
        seenHitIds.add(id);
        let layerId: string | undefined;
        if (item.layerId !== undefined) {
          if (typeof item.layerId !== 'string' || !layerIds.has(item.layerId)) {
            issues.push({
              code: 'ERR_UNKNOWN_LAYER',
              field: `${itemField}.layerId`,
              message: `hitArea references unknown layer "${String(item.layerId)}"`,
            });
          } else {
            layerId = item.layerId;
          }
        }
        const commands = validateCommands(issues, item.commands, `${itemField}.commands`, commandBudget);
        if (commands) {
          hitAreas.push({ id, layerId, commands });
        }
      }
    }
  }

  // props (optional G2 prop declarations)
  const props: VectorProp[] = [];
  if (raw.props !== undefined) {
    const pField = `${fieldPrefix}.props`;
    if (!Array.isArray(raw.props)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: pField, message: 'props must be an array' });
    } else if (raw.props.length > PACK_LIMITS.maxPropsPerMember) {
      issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: pField, message: `props exceeds ${PACK_LIMITS.maxPropsPerMember}` });
    } else {
      const seenPropIds = new Set<string>();
      const validAnchorNames = new Set<string>(['seat', 'leftHand', 'rightHand']);
      if (anchors.mouth) validAnchorNames.add('mouth');
      if (anchors.custom) {
        for (const k of Object.keys(anchors.custom)) validAnchorNames.add(k);
      }
      for (let i = 0; i < raw.props.length; i++) {
        const itemField = `${pField}[${i}]`;
        const item = raw.props[i];
        if (!isRecord(item)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: itemField, message: 'prop must be an object' });
          continue;
        }
        const id = typeof item.id === 'string' && IDENT_PATTERN.test(item.id) ? item.id : null;
        if (!id) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.id`, message: 'Invalid prop id' });
          continue;
        }
        if (seenPropIds.has(id)) {
          issues.push({ code: 'ERR_DUPLICATE_ID', field: `${itemField}.id`, message: `Duplicate prop id "${id}"` });
          continue;
        }
        seenPropIds.add(id);
        const z = item.z as VectorLayerBucket;
        if (!SUPPORTED_LAYER_BUCKETS.includes(z)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.z`, message: `Prop z must be one of ${SUPPORTED_LAYER_BUCKETS.join(', ')}` });
        }
        let anchor: string | undefined;
        if (item.anchor !== undefined) {
          if (typeof item.anchor !== 'string' || !validAnchorNames.has(item.anchor)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.anchor`, message: `Prop references unknown anchor "${String(item.anchor)}"` });
          } else {
            anchor = item.anchor;
          }
        }
        let pivot: readonly [number, number] | undefined;
        if (item.pivot !== undefined) {
          if (!Array.isArray(item.pivot) || item.pivot.length !== 2 || !isCoord(item.pivot[0]) || !isCoord(item.pivot[1])) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.pivot`, message: 'prop pivot must be [x, y] finite coords' });
          } else {
            pivot = [item.pivot[0], item.pivot[1]];
          }
        }
        const shapes = validateShapes(issues, item.shapes, palette, `${itemField}.shapes`, commandBudget);
        if (shapes && SUPPORTED_LAYER_BUCKETS.includes(z)) {
          props.push({
            id,
            z,
            anchor,
            pivot,
            defaultVisible: item.defaultVisible === true,
            shapes,
          });
        }
      }
    }
  }

  // accessories (optional wearable accessory declarations for plugin packs)
  const accessories: VectorAccessory[] = [];
  if (raw.accessories !== undefined) {
    const aField = `${fieldPrefix}.accessories`;
    if (!Array.isArray(raw.accessories)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: aField, message: 'accessories must be an array' });
    } else if (raw.accessories.length > PACK_LIMITS.maxAccessoriesPerMember) {
      issues.push({
        code: 'ERR_LIMIT_EXCEEDED',
        field: aField,
        message: `accessories exceeds ${PACK_LIMITS.maxAccessoriesPerMember}`,
      });
    } else {
      const seenAccIds = new Set<string>();
      const validAnchorNames = new Set<string>(['seat', 'leftHand', 'rightHand']);
      if (anchors.mouth) validAnchorNames.add('mouth');
      if (anchors.custom) {
        for (const k of Object.keys(anchors.custom)) validAnchorNames.add(k);
      }
      for (let i = 0; i < raw.accessories.length; i++) {
        const itemField = `${aField}[${i}]`;
        const item = raw.accessories[i];
        if (!isRecord(item)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: itemField, message: 'accessory must be an object' });
          continue;
        }
        const id = typeof item.id === 'string' && IDENT_PATTERN.test(item.id) ? item.id : null;
        if (!id) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.id`, message: 'Invalid accessory id' });
          continue;
        }
        if (seenAccIds.has(id)) {
          issues.push({ code: 'ERR_DUPLICATE_ID', field: `${itemField}.id`, message: `Duplicate accessory id "${id}"` });
          continue;
        }
        seenAccIds.add(id);
        const label = typeof item.label === 'string' && item.label.trim().length > 0 && item.label.length <= PACK_LIMITS.maxStringLength
          ? item.label.trim() : null;
        if (!label) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.label`, message: 'Accessory label must be a non-empty string' });
        }
        const z = item.z as VectorLayerBucket;
        if (!SUPPORTED_LAYER_BUCKETS.includes(z)) {
          issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.z`, message: `Accessory z must be one of ${SUPPORTED_LAYER_BUCKETS.join(', ')}` });
        }
        let anchor: string | undefined;
        if (item.anchor !== undefined) {
          if (typeof item.anchor !== 'string' || !validAnchorNames.has(item.anchor)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.anchor`, message: `Accessory references unknown anchor "${String(item.anchor)}"` });
          } else {
            anchor = item.anchor;
          }
        }
        let layerId: string | undefined;
        if (item.layerId !== undefined) {
          if (typeof item.layerId !== 'string' || !layerIds.has(item.layerId)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.layerId`, message: `Accessory references unknown layerId "${String(item.layerId)}"` });
          } else {
            layerId = item.layerId;
          }
        }
        let pivot: readonly [number, number] | undefined;
        if (item.pivot !== undefined) {
          if (!Array.isArray(item.pivot) || item.pivot.length !== 2 || !isCoord(item.pivot[0]) || !isCoord(item.pivot[1])) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.pivot`, message: 'accessory pivot must be [x, y] finite coords' });
          } else {
            pivot = [item.pivot[0], item.pivot[1]];
          }
        }
        const variants: VectorAccessoryVariant[] = [];
        const variantIds = new Set<string>();
        if (item.variants !== undefined) {
          const vField = `${itemField}.variants`;
          if (!Array.isArray(item.variants)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: vField, message: 'accessory variants must be an array' });
          } else if (item.variants.length > PACK_LIMITS.maxAccessoryVariants) {
            issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: vField, message: `accessory variants exceeds ${PACK_LIMITS.maxAccessoryVariants}` });
          } else {
            for (let vi = 0; vi < item.variants.length; vi++) {
              const vf = `${vField}[${vi}]`;
              const rv = item.variants[vi];
              if (!isRecord(rv)) {
                issues.push({ code: 'ERR_INVALID_TYPE', field: vf, message: 'accessory variant must be an object' });
                continue;
              }
              const vid = typeof rv.id === 'string' && IDENT_PATTERN.test(rv.id) ? rv.id : null;
              if (!vid) {
                issues.push({ code: 'ERR_INVALID_TYPE', field: `${vf}.id`, message: 'Invalid accessory variant id' });
                continue;
              }
              if (variantIds.has(vid)) {
                issues.push({ code: 'ERR_DUPLICATE_ID', field: `${vf}.id`, message: `Duplicate accessory variant id "${vid}"` });
                continue;
              }
              variantIds.add(vid);
              const vLabel = typeof rv.label === 'string' && rv.label.trim().length > 0 && rv.label.length <= PACK_LIMITS.maxStringLength
                ? rv.label.trim() : null;
              if (!vLabel) {
                issues.push({ code: 'ERR_INVALID_TYPE', field: `${vf}.label`, message: 'Accessory variant label must be non-empty' });
                continue;
              }
              let swatch: string | undefined;
              if (rv.swatch !== undefined) {
                if (typeof rv.swatch !== 'string' || !HEX_COLOR_PATTERN.test(rv.swatch)) {
                  issues.push({ code: 'ERR_INVALID_COLOR', field: `${vf}.swatch`, message: 'Invalid variant swatch hex color' });
                } else {
                  swatch = rv.swatch;
                }
              }
              let vPalette: Record<string, string> | undefined;
              if (rv.palette !== undefined) {
                if (!isRecord(rv.palette)) {
                  issues.push({ code: 'ERR_INVALID_TYPE', field: `${vf}.palette`, message: 'variant palette must be an object' });
                } else {
                  const entries = Object.entries(rv.palette);
                  if (entries.length > PACK_LIMITS.maxPaletteEntries) {
                    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${vf}.palette`, message: 'variant palette exceeds limit' });
                  } else {
                    vPalette = {};
                    for (const [pk, pv] of entries) {
                      if (!IDENT_PATTERN.test(pk) || typeof pv !== 'string' || !HEX_COLOR_PATTERN.test(pv)) {
                        issues.push({ code: 'ERR_INVALID_COLOR', field: `${vf}.palette.${pk}`, message: 'Invalid variant palette entry' });
                        continue;
                      }
                      vPalette[pk] = pv;
                    }
                  }
                }
              }
              variants.push({ id: vid, label: vLabel, swatch, palette: vPalette });
            }
          }
        }
        let defaultVariant: string | undefined;
        if (item.defaultVariant !== undefined) {
          if (typeof item.defaultVariant !== 'string' || !variantIds.has(item.defaultVariant)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.defaultVariant`, message: 'defaultVariant must match a variant id' });
          } else {
            defaultVariant = item.defaultVariant;
          }
        } else if (variants.length > 0) {
          defaultVariant = variants[0].id;
        }
        // Only keys present in every variant can supplement the model palette.
        // Validate geometry once so changing colors never multiplies the command budget.
        const availableColors = { ...palette };
        for (const [key, color] of Object.entries(variants[0]?.palette ?? {})) {
          if (variants.every(v => v.palette && Object.prototype.hasOwnProperty.call(v.palette, key))) {
            availableColors[key] = color;
          }
        }
        const shapes = validateShapes(issues, item.shapes, availableColors, `${itemField}.shapes`, commandBudget);
        if (shapes && label && SUPPORTED_LAYER_BUCKETS.includes(z)) {
          accessories.push({
            id,
            label,
            z,
            anchor,
            layerId,
            pivot,
            defaultEnabled: item.defaultEnabled === true,
            defaultVariant,
            variants: variants.length > 0 ? variants : undefined,
            shapes,
          });
        }
      }
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      viewBox,
      seat,
      scale,
      deviceTheme,
      palette,
      layers,
      anchors,
      arms,
      eyes,
      hitAreas,
      props: props.length > 0 ? props : undefined,
      accessories: accessories.length > 0 ? accessories : undefined,
    },
  };
}

interface TargetContext {
  readonly layerIds: ReadonlySet<string>;
  readonly deformersByLayer: ReadonlyMap<string, ReadonlySet<string>>;
  readonly morphsByLayer: ReadonlyMap<string, ReadonlySet<string>>;
  readonly propIds: ReadonlySet<string>;
}

function buildTargetContext(model: VectorModelData): TargetContext {
  const layerIds = new Set<string>();
  const deformersByLayer = new Map<string, Set<string>>();
  const morphsByLayer = new Map<string, Set<string>>();
  for (const layer of model.layers) {
    layerIds.add(layer.id);
    if (layer.deformers && layer.deformers.length > 0) {
      deformersByLayer.set(layer.id, new Set(layer.deformers.map((d) => d.id)));
    }
    const morphSet = new Set<string>();
    for (const shape of layer.shapes) {
      if (shape.morphTargets) {
        for (const name of Object.keys(shape.morphTargets)) morphSet.add(name);
      }
    }
    if (morphSet.size > 0) morphsByLayer.set(layer.id, morphSet);
  }
  const propIds = new Set<string>((model.props ?? []).map((p) => p.id));
  return { layerIds, deformersByLayer, morphsByLayer, propIds };
}

function validateTarget(
  issues: ValidationIssue[],
  rawTarget: unknown,
  ctx: TargetContext,
  field: string,
): string | null {
  if (typeof rawTarget !== 'string' || !rawTarget.includes('.')) {
    issues.push({ code: 'ERR_INVALID_BEHAVIOR', field, message: 'Target must be "<layerId>.<property>"' });
    return null;
  }
  const parts = rawTarget.split('.');

  // G2 prop target: "prop.<propId>.<x|y|rotationDeg|scaleX|scaleY|opacity|visible>"
  if (parts[0] === 'prop' && parts.length === 3) {
    const [, propId, propKey] = parts;
    if (!ctx.propIds.has(propId)) {
      issues.push({ code: 'ERR_UNKNOWN_LAYER', field, message: `Target references unknown prop "${propId}"` });
      return null;
    }
    if (!(SUPPORTED_PROP_BEHAVIOR_PROPS as readonly string[]).includes(propKey)) {
      issues.push({
        code: 'ERR_UNSUPPORTED_PROPERTY',
        field,
        message: `Unsupported prop property "${propKey}" (allowed: ${SUPPORTED_PROP_BEHAVIOR_PROPS.join(', ')})`,
      });
      return null;
    }
    return rawTarget;
  }

  // G2 hand override target: "hand.<left|right>.<x|y|blend>"
  if (parts[0] === 'hand' && parts.length === 3 && (parts[1] === 'left' || parts[1] === 'right')) {
    if (parts[2] !== 'x' && parts[2] !== 'y' && parts[2] !== 'blend') {
      issues.push({ code: 'ERR_UNSUPPORTED_PROPERTY', field, message: `Unsupported hand property "${parts[2]}" (allowed: x, y, blend)` });
      return null;
    }
    return rawTarget;
  }

  // G1 deformer target: "<layerId>.deform.<deformerId>.<dx|dy>"
  if (parts.length === 4 && parts[1] === 'deform') {
    const [layerId, , deformerId, axis] = parts;
    if (!ctx.layerIds.has(layerId)) {
      issues.push({ code: 'ERR_UNKNOWN_LAYER', field, message: `Target references unknown layer "${layerId}"` });
      return null;
    }
    if (!ctx.deformersByLayer.get(layerId)?.has(deformerId)) {
      issues.push({ code: 'ERR_UNSUPPORTED_PROPERTY', field, message: `Unknown deformer "${deformerId}" on layer "${layerId}"` });
      return null;
    }
    if (axis !== 'dx' && axis !== 'dy') {
      issues.push({ code: 'ERR_UNSUPPORTED_PROPERTY', field, message: `Deformer axis must be dx or dy (got "${axis}")` });
      return null;
    }
    return rawTarget;
  }

  // G1 morph target: "<layerId>.morph.<morphName>"
  if (parts.length === 3 && parts[1] === 'morph') {
    const [layerId, , morphName] = parts;
    if (!ctx.layerIds.has(layerId)) {
      issues.push({ code: 'ERR_UNKNOWN_LAYER', field, message: `Target references unknown layer "${layerId}"` });
      return null;
    }
    if (!ctx.morphsByLayer.get(layerId)?.has(morphName)) {
      issues.push({ code: 'ERR_UNSUPPORTED_PROPERTY', field, message: `Unknown morphTarget "${morphName}" on layer "${layerId}"` });
      return null;
    }
    return rawTarget;
  }

  // Standard v1 target: "<layerId>.<property>"
  const dot = rawTarget.indexOf('.');
  const layerId = rawTarget.slice(0, dot);
  const prop = rawTarget.slice(dot + 1) as BehaviorTargetProperty;
  if (!ctx.layerIds.has(layerId)) {
    issues.push({ code: 'ERR_UNKNOWN_LAYER', field, message: `Target references unknown layer "${layerId}"` });
    return null;
  }
  if (!SUPPORTED_BEHAVIOR_PROPS.includes(prop)) {
    issues.push({
      code: 'ERR_UNSUPPORTED_PROPERTY',
      field,
      message: `Unsupported layer property "${prop}" (allowed: ${SUPPORTED_BEHAVIOR_PROPS.join(', ')})`,
    });
    return null;
  }
  return rawTarget;
}

function validateHoldIntervals(
  issues: ValidationIssue[],
  raw: unknown,
  field: string,
): readonly HoldInterval[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    issues.push({ code: 'ERR_INVALID_BEHAVIOR', field, message: 'holdIntervals must be an array of [startMs, endMs]' });
    return undefined;
  }
  if (raw.length > PACK_LIMITS.maxHoldIntervals) {
    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field, message: `holdIntervals exceeds ${PACK_LIMITS.maxHoldIntervals}` });
    return undefined;
  }
  const out: HoldInterval[] = [];
  let prevEnd = 0;
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!Array.isArray(item) || item.length !== 2 || !isFiniteNum(item[0]) || !isFiniteNum(item[1])) {
      issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${field}[${i}]`, message: 'holdInterval must be [startMs, endMs]' });
      continue;
    }
    if (item[0] < prevEnd || item[1] <= item[0] || item[1] > PACK_LIMITS.maxTransitionDurationMs) {
      issues.push({ code: 'ERR_UNSORTED_KEYFRAMES', field: `${field}[${i}]`, message: 'holdIntervals must be sorted non-overlapping within budget' });
      continue;
    }
    prevEnd = item[1];
    out.push([item[0], item[1]]);
  }
  return out;
}

function validateTimelineMeta(
  issues: ValidationIssue[],
  raw: Record<string, unknown>,
  field: string,
): {
  durationMs?: number;
  maxFrames?: number;
  holdIntervals?: readonly HoldInterval[];
  mirrorOnFlip?: boolean;
} {
  let durationMs: number | undefined;
  if (raw.durationMs !== undefined) {
    if (!isFiniteNum(raw.durationMs) || raw.durationMs <= 0) {
      issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.durationMs`, message: 'durationMs must be positive' });
    } else if (raw.durationMs > PACK_LIMITS.maxTransitionDurationMs) {
      issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${field}.durationMs`, message: `durationMs exceeds ${PACK_LIMITS.maxTransitionDurationMs} ms` });
    } else {
      durationMs = raw.durationMs;
    }
  }
  let maxFrames: number | undefined;
  if (raw.maxFrames !== undefined) {
    if (!isFiniteNum(raw.maxFrames) || !Number.isInteger(raw.maxFrames) || raw.maxFrames < 1) {
      issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.maxFrames`, message: 'maxFrames must be a positive integer' });
    } else if (raw.maxFrames > PACK_LIMITS.maxTransitionFrames) {
      issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${field}.maxFrames`, message: `maxFrames exceeds ${PACK_LIMITS.maxTransitionFrames}` });
    } else {
      maxFrames = raw.maxFrames;
    }
  }
  const holdIntervals = validateHoldIntervals(issues, raw.holdIntervals, `${field}.holdIntervals`);
  const mirrorOnFlip = raw.mirrorOnFlip !== undefined ? Boolean(raw.mirrorOnFlip) : undefined;
  return { durationMs, maxFrames, holdIntervals, mirrorOnFlip };
}

function validateKeyframes(
  issues: ValidationIssue[],
  raw: unknown,
  field: string,
): readonly KeyframePoint[] | null {
  if (!Array.isArray(raw) || raw.length < 2) {
    issues.push({ code: 'ERR_INVALID_BEHAVIOR', field, message: 'keyframes must contain at least 2 [ms, value] pairs' });
    return null;
  }
  if (raw.length > PACK_LIMITS.maxKeyframesPerTrack) {
    issues.push({ code: 'ERR_LIMIT_EXCEEDED', field, message: `keyframes exceeds ${PACK_LIMITS.maxKeyframesPerTrack}` });
    return null;
  }
  const points: KeyframePoint[] = [];
  let prevTime = -1;
  for (let i = 0; i < raw.length; i++) {
    const pair = raw[i];
    if (!Array.isArray(pair) || pair.length !== 2 || !isFiniteNum(pair[0]) || !isFiniteNum(pair[1])) {
      issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${field}[${i}]`, message: 'Keyframe must be [ms, value] of finite numbers' });
      return null;
    }
    if (pair[0] < 0 || pair[0] < prevTime) {
      issues.push({
        code: 'ERR_UNSORTED_KEYFRAMES',
        field: `${field}[${i}][0]`,
        message: `Keyframe timestamp ${pair[0]} must be >= 0 and non-decreasing (prev ${prevTime})`,
      });
      return null;
    }
    prevTime = pair[0];
    points.push([pair[0], pair[1]]);
  }
  return points;
}

function validateBehavior(
  issues: ValidationIssue[],
  raw: unknown,
  ctx: TargetContext,
  hasPointerTrigger: boolean,
  hasTimeTrigger: boolean,
  field: string,
): Behavior | null {
  if (!isRecord(raw)) {
    issues.push({ code: 'ERR_INVALID_BEHAVIOR', field, message: 'behavior must be an object' });
    return null;
  }

  // Pointer-driven behavior: { bindings, release? }
  if (Array.isArray(raw.bindings)) {
    if (hasTimeTrigger && !hasPointerTrigger) {
      issues.push({ code: 'ERR_INVALID_BEHAVIOR', field, message: 'Pointer bindings require a pointer trigger' });
      return null;
    }
    if (raw.bindings.length === 0 || raw.bindings.length > PACK_LIMITS.maxBindingsPerAction) {
      issues.push({
        code: raw.bindings.length === 0 ? 'ERR_INVALID_BEHAVIOR' : 'ERR_LIMIT_EXCEEDED',
        field: `${field}.bindings`,
        message: `bindings count must be in [1, ${PACK_LIMITS.maxBindingsPerAction}]`,
      });
      return null;
    }
    const bindings: PointerBinding[] = [];
    for (let i = 0; i < raw.bindings.length; i++) {
      const bField = `${field}.bindings[${i}]`;
      const b = raw.bindings[i];
      if (!isRecord(b)) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: bField, message: 'Binding must be an object' });
        continue;
      }
      const input = b.input as PointerBindingInput;
      if (!SUPPORTED_POINTER_INPUTS.includes(input)) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${bField}.input`, message: `Unsupported input "${String(b.input)}"` });
      }
      const rangeArr = Array.isArray(b.range) ? b.range : null;
      const rangeOk = rangeArr !== null && rangeArr.length === 2
        && isFiniteNum(rangeArr[0]) && isFiniteNum(rangeArr[1]) && rangeArr[0] < rangeArr[1];
      if (!rangeOk) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${bField}.range`, message: 'range must be [min, max] with min < max' });
      }
      const valuesArr = Array.isArray(b.values) ? b.values : null;
      const valuesOk = valuesArr !== null && valuesArr.length === 2
        && isFiniteNum(valuesArr[0]) && isFiniteNum(valuesArr[1]);
      if (!valuesOk) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${bField}.values`, message: 'values must be [start, end] of finite numbers' });
      }
      const target = validateTarget(issues, b.target, ctx, `${bField}.target`);
      if (SUPPORTED_POINTER_INPUTS.includes(input) && rangeOk && valuesOk && target && rangeArr && valuesArr) {
        bindings.push({
          input,
          range: [rangeArr[0] as number, rangeArr[1] as number],
          target,
          values: [valuesArr[0] as number, valuesArr[1] as number],
        });
      }
    }

    let release: ReleaseSpec | undefined;
    if (raw.release !== undefined) {
      if (!isRecord(raw.release)
        || !isFiniteNum(raw.release.durationMs) || raw.release.durationMs < 0 || raw.release.durationMs > 5_000
        || !SUPPORTED_EASINGS.includes(raw.release.easing as ReleaseSpec['easing'])) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: `${field}.release`, message: 'Invalid release spec' });
      } else {
        release = { durationMs: raw.release.durationMs, easing: raw.release.easing as ReleaseSpec['easing'] };
      }
    }
    return { kind: 'pointer', bindings, release } as PointerBehavior;
  }

  // Timeline behavior: { target, keyframes, loop?, durationMs?, maxFrames?, holdIntervals?, mirrorOnFlip? } or { tracks, ... }
  const meta = validateTimelineMeta(issues, raw, field);
  if (raw.tracks !== undefined) {
    if (!Array.isArray(raw.tracks) || raw.tracks.length === 0 || raw.tracks.length > PACK_LIMITS.maxTracksPerAction) {
      issues.push({
        code: !Array.isArray(raw.tracks) || raw.tracks.length === 0 ? 'ERR_INVALID_BEHAVIOR' : 'ERR_LIMIT_EXCEEDED',
        field: `${field}.tracks`,
        message: `tracks must have 1..${PACK_LIMITS.maxTracksPerAction} entries`,
      });
      return null;
    }
    const tracks: KeyframeTrack[] = [];
    for (let i = 0; i < raw.tracks.length; i++) {
      const tField = `${field}.tracks[${i}]`;
      const tr = raw.tracks[i];
      if (!isRecord(tr)) {
        issues.push({ code: 'ERR_INVALID_BEHAVIOR', field: tField, message: 'Track must be an object' });
        continue;
      }
      const target = validateTarget(issues, tr.target, ctx, `${tField}.target`);
      const keyframes = validateKeyframes(issues, tr.keyframes, `${tField}.keyframes`);
      if (target && keyframes) {
        tracks.push({ target, keyframes, loop: tr.loop === undefined ? undefined : Boolean(tr.loop) });
      }
    }
    return { kind: 'timeline', tracks, loop: Boolean(raw.loop), ...meta } as TimelineBehavior;
  }

  const target = validateTarget(issues, raw.target, ctx, `${field}.target`);
  const keyframes = validateKeyframes(issues, raw.keyframes, `${field}.keyframes`);
  if (!target || !keyframes) return null;
  return { kind: 'timeline', target, keyframes, loop: Boolean(raw.loop), ...meta } as TimelineBehavior;
}

function validateTrigger(
  issues: ValidationIssue[],
  raw: unknown,
  hitAreaIds: ReadonlySet<string>,
  field: string,
): Trigger | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    issues.push({ code: 'ERR_INVALID_TRIGGER', field, message: 'Trigger must be an object with a string type' });
    return null;
  }
  switch (raw.type) {
    case 'pointer': {
      if (typeof raw.area !== 'string' || !hitAreaIds.has(raw.area)) {
        issues.push({
          code: 'ERR_UNKNOWN_HIT_AREA',
          field: `${field}.area`,
          message: `Pointer trigger references unknown hitArea "${String(raw.area)}"`,
        });
        return null;
      }
      if (!SUPPORTED_GESTURES.includes(raw.gesture as PointerGestureKind)) {
        issues.push({ code: 'ERR_INVALID_TRIGGER', field: `${field}.gesture`, message: `Unsupported gesture "${String(raw.gesture)}"` });
        return null;
      }
      return { type: 'pointer', area: raw.area, gesture: raw.gesture as PointerGestureKind };
    }
    case 'menu': {
      const label = raw.label !== undefined ? validateNonEmptyString(issues, raw.label, `${field}.label`, 40) ?? undefined : undefined;
      return { type: 'menu', label };
    }
    case 'idle': {
      if (!isFiniteNum(raw.afterMs) || raw.afterMs < 0) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.afterMs`, message: 'idle.afterMs must be >= 0' });
        return null;
      }
      const priority = raw.priority !== undefined
        ? (isFiniteNum(raw.priority) ? raw.priority : (issues.push({ code: 'ERR_INVALID_NUMBER', field: `${field}.priority`, message: 'priority must be finite' }), 0))
        : undefined;
      return { type: 'idle', afterMs: raw.afterMs, priority, loop: raw.loop !== undefined ? Boolean(raw.loop) : undefined };
    }
    case 'random': {
      if (!isFiniteNum(raw.intervalMs) || raw.intervalMs < 100) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.intervalMs`, message: 'random.intervalMs must be >= 100' });
        return null;
      }
      if (!isFiniteNum(raw.chance) || raw.chance <= 0 || raw.chance > 1) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.chance`, message: 'random.chance must be in (0, 1]' });
        return null;
      }
      const weight = raw.weight ?? 1;
      if (!isFiniteNum(weight) || weight <= 0) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.weight`, message: 'random.weight must be > 0' });
        return null;
      }
      const cooldownMs = raw.cooldownMs ?? 0;
      if (!isFiniteNum(cooldownMs) || cooldownMs < 0) {
        issues.push({ code: 'ERR_OUT_OF_RANGE', field: `${field}.cooldownMs`, message: 'random.cooldownMs must be >= 0' });
        return null;
      }
      return { type: 'random', intervalMs: raw.intervalMs, chance: raw.chance, weight, cooldownMs };
    }
    case 'restReminder': {
      if (raw.phase !== 'start' && raw.phase !== 'acknowledge') {
        issues.push({ code: 'ERR_INVALID_TRIGGER', field: `${field}.phase`, message: 'restReminder.phase must be "start" or "acknowledge"' });
        return null;
      }
      return { type: 'restReminder', phase: raw.phase };
    }
    case 'entrance':
      return { type: 'entrance' };
    case 'exit':
      return { type: 'exit' };
    default:
      issues.push({ code: 'ERR_INVALID_TRIGGER', field: `${field}.type`, message: `Unsupported trigger type "${raw.type}"` });
      return null;
  }
}

export function validateVectorPack(
  rawManifest: unknown,
  rawModelsByPath: Readonly<Record<string, unknown>>,
): ValidationResult<VectorPackData> {
  const issues: ValidationIssue[] = [];
  if (!checkJsonDepth(rawManifest, PACK_LIMITS.maxJsonDepth)) {
    return {
      ok: false,
      issues: [{ code: 'ERR_MAX_DEPTH_EXCEEDED', field: 'manifest', message: `Manifest JSON depth exceeds ${PACK_LIMITS.maxJsonDepth}` }],
    };
  }
  if (!isRecord(rawManifest)) {
    return { ok: false, issues: [{ code: 'ERR_INVALID_TYPE', field: 'manifest', message: 'Manifest must be an object' }] };
  }

  if (rawManifest.apiVersion !== PACK_API_VERSION) {
    issues.push({
      code: 'ERR_UNSUPPORTED_API_VERSION',
      field: 'manifest.apiVersion',
      message: `Unsupported apiVersion "${String(rawManifest.apiVersion)}" (expected ${PACK_API_VERSION})`,
    });
  }

  const id = typeof rawManifest.id === 'string' ? rawManifest.id : '';
  if (!isValidPackId(id)) {
    issues.push({ code: 'ERR_INVALID_PACK_ID', field: 'manifest.id', message: `Invalid pack id "${id}"` });
  } else if (isBuiltinPackId(id)) {
    issues.push({ code: 'ERR_RESERVED_PACK_ID', field: 'manifest.id', message: `Pack id "${id}" uses reserved "builtin." namespace` });
  }

  const name = validateNonEmptyString(issues, rawManifest.name, 'manifest.name');
  const version = validateNonEmptyString(issues, rawManifest.version, 'manifest.version', 40);
  const author = validateNonEmptyString(issues, rawManifest.author, 'manifest.author');

  if (!Array.isArray(rawManifest.members) || rawManifest.members.length !== 2) {
    issues.push({ code: 'ERR_INVALID_MEMBER_COUNT', field: 'manifest.members', message: 'v1 pack must define exactly 2 members' });
    return { ok: false, issues };
  }

  const members: PackManifestMember[] = [];
  const models: Record<string, VectorModelData> = {};
  const memberIds = new Set<string>();
  const targetCtxByMember = new Map<string, TargetContext>();

  for (let i = 0; i < 2; i++) {
    const mField = `manifest.members[${i}]`;
    const rawMember: unknown = (rawManifest.members as unknown[])[i];
    if (!isRecord(rawMember)) {
      issues.push({ code: 'ERR_INVALID_TYPE', field: mField, message: 'Member must be an object' });
      continue;
    }
    const memberId = typeof rawMember.id === 'string' ? rawMember.id : '';
    if (!isValidMemberId(memberId)) {
      issues.push({ code: 'ERR_INVALID_MEMBER_ID', field: `${mField}.id`, message: `Invalid member id "${memberId}"` });
    } else if (memberIds.has(memberId)) {
      issues.push({ code: 'ERR_DUPLICATE_MEMBER_ID', field: `${mField}.id`, message: `Duplicate member id "${memberId}"` });
    } else {
      memberIds.add(memberId);
    }

    const memberName = validateNonEmptyString(issues, rawMember.name, `${mField}.name`, 60);
    const modelPath = typeof rawMember.model === 'string' ? rawMember.model : '';
    if (!MODEL_PATH_PATTERN.test(modelPath)) {
      issues.push({
        code: 'ERR_INVALID_MODEL_PATH',
        field: `${mField}.model`,
        message: `Model path "${modelPath}" must match characters/<name>.json`,
      });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(rawModelsByPath, modelPath)) {
      issues.push({ code: 'ERR_MISSING_MODEL', field: `${mField}.model`, message: `Model file "${modelPath}" not found in pack` });
      continue;
    }

    const modelRes = validateVectorModel(rawModelsByPath[modelPath], modelPath);
    if (!modelRes.ok) {
      issues.push(...modelRes.issues);
      continue;
    }
    const model = modelRes.value;
    models[modelPath] = model;
    const targetCtx = buildTargetContext(model);
    targetCtxByMember.set(memberId, targetCtx);
    const hitAreaIds = new Set((model.hitAreas ?? []).map((h) => h.id));

    // Optional actions (omitted === [])
    const actions: ActionRegistration[] = [];
    if (rawMember.actions !== undefined) {
      const aField = `${mField}.actions`;
      if (!Array.isArray(rawMember.actions)) {
        issues.push({ code: 'ERR_INVALID_TYPE', field: aField, message: 'actions must be an array' });
      } else if (rawMember.actions.length > PACK_LIMITS.maxActionsPerMember) {
        issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: aField, message: `actions exceeds ${PACK_LIMITS.maxActionsPerMember}` });
      } else {
        const seenActionIds = new Set<string>();
        for (let ai = 0; ai < rawMember.actions.length; ai++) {
          const itemField = `${aField}[${ai}]`;
          const rawAction = rawMember.actions[ai];
          if (!isRecord(rawAction)) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: itemField, message: 'Action must be an object' });
            continue;
          }
          const actionId = typeof rawAction.id === 'string' && IDENT_PATTERN.test(rawAction.id) ? rawAction.id : null;
          if (!actionId) {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.id`, message: 'Invalid action id' });
            continue;
          }
          if (seenActionIds.has(actionId)) {
            issues.push({ code: 'ERR_DUPLICATE_ID', field: `${itemField}.id`, message: `Duplicate action id "${actionId}"` });
            continue;
          }
          seenActionIds.add(actionId);

          const label = rawAction.label !== undefined
            ? validateNonEmptyString(issues, rawAction.label, `${itemField}.label`, 40) ?? undefined
            : undefined;

          const interruptible = rawAction.interruptible;
          if (interruptible !== undefined && typeof interruptible !== 'boolean') {
            issues.push({ code: 'ERR_INVALID_TYPE', field: `${itemField}.interruptible`, message: 'interruptible must be a boolean' });
            continue;
          }
          if (!Array.isArray(rawAction.triggers) || rawAction.triggers.length === 0) {
            issues.push({ code: 'ERR_INVALID_TRIGGER', field: `${itemField}.triggers`, message: 'Action must define at least 1 trigger' });
            continue;
          }
          if (rawAction.triggers.length > PACK_LIMITS.maxTriggersPerAction) {
            issues.push({ code: 'ERR_LIMIT_EXCEEDED', field: `${itemField}.triggers`, message: `triggers exceeds ${PACK_LIMITS.maxTriggersPerAction}` });
            continue;
          }
          const triggers: Trigger[] = [];
          for (let ti = 0; ti < rawAction.triggers.length; ti++) {
            const tr = validateTrigger(issues, rawAction.triggers[ti], hitAreaIds, `${itemField}.triggers[${ti}]`);
            if (tr) triggers.push(tr);
          }

          const hasPointer = triggers.some((t) => t.type === 'pointer');
          const hasTime = triggers.some((t) => t.type !== 'pointer');
          const behavior = validateBehavior(issues, rawAction.behavior, targetCtx, hasPointer, hasTime, `${itemField}.behavior`);
          if (triggers.length > 0 && behavior) {
            actions.push({ id: actionId, label, interruptible, triggers, behavior });
          }
        }
      }
    }

    if (memberName) {
      members.push({ id: memberId, name: memberName, model: modelPath, actions });
    }
  }

  // Optional handoffs (omitted === [])
  const handoffs: Handoff[] = [];
  if (rawManifest.handoffs !== undefined) {
    if (!Array.isArray(rawManifest.handoffs)) {
      issues.push({ code: 'ERR_INVALID_HANDOFF', field: 'manifest.handoffs', message: 'handoffs must be an array' });
    } else {
      const seenDirections = new Set<string>();
      for (let hi = 0; hi < rawManifest.handoffs.length; hi++) {
        const hField = `manifest.handoffs[${hi}]`;
        const rawH = rawManifest.handoffs[hi];
        if (!isRecord(rawH)) {
          issues.push({ code: 'ERR_INVALID_HANDOFF', field: hField, message: 'Handoff must be an object' });
          continue;
        }
        const from = typeof rawH.from === 'string' ? rawH.from : '';
        const to = typeof rawH.to === 'string' ? rawH.to : '';
        if (!memberIds.has(from) || !memberIds.has(to) || from === to) {
          issues.push({ code: 'ERR_INVALID_HANDOFF', field: hField, message: `Handoff must reference two distinct members in this pack` });
          continue;
        }
        const dirKey = `${from}->${to}`;
        if (seenDirections.has(dirKey)) {
          issues.push({ code: 'ERR_DUPLICATE_ID', field: hField, message: `Duplicate handoff direction "${dirKey}"` });
          continue;
        }
        seenDirections.add(dirKey);
        const emptyCtx: TargetContext = {
          layerIds: new Set<string>(),
          deformersByLayer: new Map(),
          morphsByLayer: new Map(),
          propIds: new Set<string>(),
        };
        const fromCtx = targetCtxByMember.get(from) ?? emptyCtx;
        const toCtx = targetCtxByMember.get(to) ?? emptyCtx;
        const behavior = validateBehavior(issues, rawH.behavior, fromCtx, false, true, `${hField}.behavior`);
        let partnerBehavior: TimelineBehavior | undefined;
        if (rawH.partnerBehavior !== undefined) {
          const parsedPartner = validateBehavior(issues, rawH.partnerBehavior, toCtx, false, true, `${hField}.partnerBehavior`);
          if (parsedPartner && ('keyframes' in parsedPartner || 'tracks' in parsedPartner)) {
            partnerBehavior = parsedPartner;
          }
        }
        const hMeta = validateTimelineMeta(issues, rawH, hField);
        if (behavior) {
          handoffs.push({
            from,
            to,
            behavior,
            partnerBehavior,
            ...hMeta,
          });
        }
      }
    }
  }

  if (issues.length > 0 || members.length !== 2 || !name || !version || !author) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    value: {
      manifest: {
        apiVersion: 1,
        id,
        name,
        version,
        author,
        members: [members[0], members[1]],
        handoffs,
      },
      models,
    },
  };
}
