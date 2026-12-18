import { deviceThemeForMemberIndex, deviceThemeForPreset } from '../deviceTheme';
import type { ActionRegistration, DeviceTheme, Handoff } from '../types';
import {
  validateVectorPack,
  type LayerDeformer, type PathCommand, type VectorAccessory, type VectorAnchors, type VectorEyes,
  type VectorLayerBucket, type VectorModelData, type VectorPackData, type VectorProp, type VectorShape,
} from './schema';

const SCENE_SEAT_ORIGIN = Object.freeze({ x: 300, y: 318 });

export interface CompiledShape {
  readonly path: Path2D;
  readonly commands: readonly PathCommand[];
  readonly morphTargets?: Readonly<Record<string, readonly PathCommand[]>>;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth: number;
  readonly fillRule: 'nonzero' | 'evenodd';
  readonly lineCap: 'butt' | 'round' | 'square';
  readonly lineJoin: 'miter' | 'round' | 'bevel';
  readonly opacity: number;
}

export interface CompiledLayer {
  readonly id: string;
  readonly z: VectorLayerBucket;
  readonly pivotX: number;
  readonly pivotY: number;
  readonly shapes: readonly CompiledShape[];
  readonly deformers?: readonly LayerDeformer[];
  readonly deformersByShape?: ReadonlyMap<number, readonly LayerDeformer[]>;
}

export interface CompiledProp {
  readonly id: string;
  readonly z: VectorLayerBucket;
  readonly anchor: string;
  readonly pivotX: number;
  readonly pivotY: number;
  readonly defaultVisible: boolean;
  readonly shapes: readonly CompiledShape[];
}

export interface CompiledAccessory {
  readonly id: string;
  readonly label: string;
  readonly z: VectorLayerBucket;
  readonly anchor: string;
  readonly layerId?: string;
  readonly pivotX: number;
  readonly pivotY: number;
  readonly defaultEnabled: boolean;
  readonly defaultVariant?: string;
  readonly defaultShapes: readonly CompiledShape[];
  readonly variantShapes: ReadonlyMap<string, readonly CompiledShape[]>;
}

export interface CompiledHitArea {
  readonly id: string;
  readonly layerId?: string;
  readonly path: Path2D;
}

export interface CompiledArms {
  readonly width: number;
  readonly maxReach: number;
  readonly fill: string;
  readonly stroke?: string;
  readonly strokeWidth: number;
  readonly pawRadius: number;
  readonly leftPawShapes?: readonly CompiledShape[];
  readonly rightPawShapes?: readonly CompiledShape[];
}

export interface CompiledEyes {
  readonly radiusX: number;
  readonly radiusY: number;
  readonly color: string;
  readonly highlightColor?: string;
  readonly gazeRange: number;
  readonly blinkIntervalMs: number;
  readonly blinkDurationMs: number;
}

export interface CompiledMember {
  readonly id: string;
  readonly name: string;
  readonly deviceTheme: DeviceTheme;
  readonly seatX: number;
  readonly seatY: number;
  readonly modelToScene: DOMMatrix;
  readonly scale: number;
  readonly layers: readonly CompiledLayer[];
  readonly layersById: ReadonlyMap<string, CompiledLayer>;
  readonly behindDeskLayers: readonly CompiledLayer[];
  readonly frontLayers: readonly CompiledLayer[];
  readonly overlayLayers: readonly CompiledLayer[];
  readonly props: readonly CompiledProp[];
  readonly propsById: ReadonlyMap<string, CompiledProp>;
  readonly behindDeskProps: readonly CompiledProp[];
  readonly frontProps: readonly CompiledProp[];
  readonly overlayProps: readonly CompiledProp[];
  readonly accessories: readonly CompiledAccessory[];
  readonly behindDeskAccessories: readonly CompiledAccessory[];
  readonly frontAccessories: readonly CompiledAccessory[];
  readonly overlayAccessories: readonly CompiledAccessory[];
  readonly anchors: VectorAnchors;
  readonly arms: CompiledArms;
  readonly eyes: CompiledEyes;
  readonly hitAreas: readonly CompiledHitArea[];
  readonly registeredPointerAreas: ReadonlySet<string>;
  readonly actions: readonly ActionRegistration[];
}

export interface CompiledVectorPack {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly members: readonly [CompiledMember, CompiledMember];
  readonly handoffs: readonly Handoff[];
}

export function pathCommandsToSvg(commands: readonly PathCommand[]): string {
  const parts: string[] = [];
  for (const cmd of commands) {
    if (cmd.length === 1) parts.push(cmd[0]);
    else parts.push(`${cmd[0]} ${cmd.slice(1).join(' ')}`);
  }
  return parts.join(' ');
}

function resolveColor(token: string | undefined, palette: Readonly<Record<string, string>>): string | undefined {
  if (!token) return undefined;
  return token.startsWith('#') ? token : palette[token];
}

function compileShapes(
  shapes: readonly VectorShape[],
  palette: Readonly<Record<string, string>>,
): readonly CompiledShape[] {
  return shapes.map((shape) => ({
    path: new Path2D(pathCommandsToSvg(shape.commands)),
    commands: shape.commands,
    morphTargets: shape.morphTargets,
    fill: resolveColor(shape.fill, palette),
    stroke: resolveColor(shape.stroke, palette),
    strokeWidth: shape.strokeWidth ?? 3,
    fillRule: shape.fillRule ?? 'nonzero',
    lineCap: shape.lineCap ?? 'round',
    lineJoin: shape.lineJoin ?? 'round',
    opacity: shape.opacity ?? 1,
  }));
}

function indexDeformersByShape(deformers: readonly LayerDeformer[] | undefined): ReadonlyMap<number, readonly LayerDeformer[]> | undefined {
  if (!deformers || deformers.length === 0) return undefined;
  const map = new Map<number, LayerDeformer[]>();
  for (const def of deformers) {
    let list = map.get(def.shapeIndex);
    if (!list) {
      list = [];
      map.set(def.shapeIndex, list);
    }
    list.push(def);
  }
  return map;
}

function computeModelToSceneMatrix(model: Pick<VectorModelData, 'seat' | 'scale'>): DOMMatrix {
  return new DOMMatrix()
    .translate(SCENE_SEAT_ORIGIN.x, SCENE_SEAT_ORIGIN.y)
    .scale(model.scale)
    .translate(-model.seat.x, -model.seat.y);
}

function compileEyes(eyes: VectorEyes | undefined, palette: Readonly<Record<string, string>>): CompiledEyes {
  return {
    radiusX: eyes?.radiusX ?? 6,
    radiusY: eyes?.radiusY ?? 7,
    color: resolveColor(eyes?.color, palette) ?? '#2a2a2a',
    highlightColor: resolveColor(eyes?.highlightColor, palette) ?? '#ffffff',
    gazeRange: eyes?.gazeRange ?? 3,
    blinkIntervalMs: eyes?.blinkIntervalMs ?? 3800,
    blinkDurationMs: eyes?.blinkDurationMs ?? 140,
  };
}

function compileProp(prop: VectorProp, model: VectorModelData): CompiledProp {
  return {
    id: prop.id,
    z: prop.z,
    anchor: prop.anchor ?? 'seat',
    pivotX: prop.pivot ? prop.pivot[0] : 0,
    pivotY: prop.pivot ? prop.pivot[1] : 0,
    defaultVisible: prop.defaultVisible === true,
    shapes: compileShapes(prop.shapes, model.palette),
  };
}

function compileAccessory(accessory: VectorAccessory, model: VectorModelData): CompiledAccessory {
  const variantShapes = new Map<string, readonly CompiledShape[]>();
  for (const variant of accessory.variants ?? []) {
    const merged = variant.palette ? { ...model.palette, ...variant.palette } : model.palette;
    variantShapes.set(variant.id, compileShapes(accessory.shapes, merged));
  }
  const defaultVariant = accessory.defaultVariant ?? accessory.variants?.[0]?.id;
  const defaultShapes = (defaultVariant ? variantShapes.get(defaultVariant) : undefined)
    ?? compileShapes(accessory.shapes, model.palette);
  return {
    id: accessory.id,
    label: accessory.label,
    z: accessory.z,
    anchor: accessory.anchor ?? 'seat',
    layerId: accessory.layerId,
    pivotX: accessory.pivot ? accessory.pivot[0] : 0,
    pivotY: accessory.pivot ? accessory.pivot[1] : 0,
    defaultEnabled: accessory.defaultEnabled === true,
    defaultVariant,
    defaultShapes,
    variantShapes,
  };
}

export function compileVectorPack(packData: VectorPackData): CompiledVectorPack {
  const validated = validateVectorPack(packData.manifest, packData.models);
  if (!validated.ok) {
    const first = validated.issues[0];
    throw new Error(`Invalid vector pack (${first.code} @ ${first.field}): ${first.message}`);
  }
  const { manifest, models } = validated.value;

  const compileMember = (index: 0 | 1): CompiledMember => {
    const member = manifest.members[index];
    const model = models[member.model];
    const layers: CompiledLayer[] = model.layers.map((layer) => ({
      id: layer.id,
      z: layer.z,
      pivotX: layer.pivot ? layer.pivot[0] : model.seat.x,
      pivotY: layer.pivot ? layer.pivot[1] : model.seat.y,
      shapes: compileShapes(layer.shapes, model.palette),
      deformers: layer.deformers,
      deformersByShape: indexDeformersByShape(layer.deformers),
    }));

    const layersById = new Map<string, CompiledLayer>();
    const behindDeskLayers: CompiledLayer[] = [];
    const frontLayers: CompiledLayer[] = [];
    const overlayLayers: CompiledLayer[] = [];
    for (const layer of layers) {
      layersById.set(layer.id, layer);
      if (layer.z === 'behindDesk') behindDeskLayers.push(layer);
      else if (layer.z === 'front') frontLayers.push(layer);
      else overlayLayers.push(layer);
    }

    const props: CompiledProp[] = (model.props ?? []).map((p) => compileProp(p, model));
    const propsById = new Map<string, CompiledProp>();
    const behindDeskProps: CompiledProp[] = [];
    const frontProps: CompiledProp[] = [];
    const overlayProps: CompiledProp[] = [];
    for (const prop of props) {
      propsById.set(prop.id, prop);
      if (prop.z === 'behindDesk') behindDeskProps.push(prop);
      else if (prop.z === 'front') frontProps.push(prop);
      else overlayProps.push(prop);
    }

    const accessories: CompiledAccessory[] = (model.accessories ?? []).map((a) => compileAccessory(a, model));
    const behindDeskAccessories: CompiledAccessory[] = [];
    const frontAccessories: CompiledAccessory[] = [];
    const overlayAccessories: CompiledAccessory[] = [];
    for (const acc of accessories) {
      if (acc.z === 'behindDesk') behindDeskAccessories.push(acc);
      else if (acc.z === 'front') frontAccessories.push(acc);
      else overlayAccessories.push(acc);
    }

    const actions = member.actions ?? [];
    const registeredPointerAreas = new Set<string>();
    for (const action of actions) {
      for (const trigger of action.triggers) {
        if (trigger.type === 'pointer') registeredPointerAreas.add(trigger.area);
      }
    }

    const hitAreas: CompiledHitArea[] = (model.hitAreas ?? []).map((area) => ({
      id: area.id,
      layerId: area.layerId,
      path: new Path2D(pathCommandsToSvg(area.commands)),
    }));

    const arms: CompiledArms = {
      width: model.arms.width,
      maxReach: model.arms.maxReach,
      fill: resolveColor(model.arms.fill, model.palette) ?? '#ffffff',
      stroke: resolveColor(model.arms.stroke, model.palette),
      strokeWidth: model.arms.strokeWidth ?? 3.2,
      pawRadius: model.arms.pawRadius ?? Math.max(6, model.arms.width * 0.65),
      leftPawShapes: model.arms.leftPawShapes ? compileShapes(model.arms.leftPawShapes, model.palette) : undefined,
      rightPawShapes: model.arms.rightPawShapes ? compileShapes(model.arms.rightPawShapes, model.palette) : undefined,
    };

    const deviceTheme = model.deviceTheme
      ? deviceThemeForPreset(model.deviceTheme)
      : deviceThemeForMemberIndex(index);

    return {
      id: member.id,
      name: member.name,
      deviceTheme,
      seatX: model.seat.x,
      seatY: model.seat.y,
      modelToScene: computeModelToSceneMatrix(model),
      scale: model.scale,
      layers,
      layersById,
      behindDeskLayers,
      frontLayers,
      overlayLayers,
      props,
      propsById,
      behindDeskProps,
      frontProps,
      overlayProps,
      accessories,
      behindDeskAccessories,
      frontAccessories,
      overlayAccessories,
      anchors: model.anchors,
      arms,
      eyes: compileEyes(model.eyes, model.palette),
      hitAreas,
      registeredPointerAreas,
      actions,
    };
  };

  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    author: manifest.author,
    members: [compileMember(0), compileMember(1)],
    handoffs: manifest.handoffs ?? [],
  };
}
