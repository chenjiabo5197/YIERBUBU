import { scene } from './bearScene';
import { resolveDeviceTheme, type DeviceThemeInput } from './characters/deviceTheme';
import { createKeycapProjection, type KeyboardLayout, type KeyPlacement } from './keyboard';

const maxProjections = 6;

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function removeProjectionNode(node: Element | null): void {
  if (!node) return;
  releaseCanvas(node.querySelector('canvas'));
  node.remove();
}

export function clearDomKeyProjections(layer: HTMLElement): void {
  for (const canvas of layer.querySelectorAll('canvas')) {
    releaseCanvas(canvas);
  }
  layer.replaceChildren();
}

export function clearCanvasKeyProjections(projections: CanvasKeyProjection[]): void {
  for (const projection of projections) {
    releaseCanvas(projection.cap.canvas);
  }
  projections.length = 0;
}

export function showKeyProjection(
  layer: HTMLElement, key: KeyPlacement, theme: DeviceThemeInput, devicesFacePet: boolean, keyboardLayout: KeyboardLayout,
): void {
  const resolved = resolveDeviceTheme(theme);
  const { canvas, center, width, light } = createKeycapProjection(key, resolved, devicesFacePet, keyboardLayout);
  const origin = document.createElement('span');
  origin.className = 'key-projection-origin';
  origin.style.left = `${center.x / scene.width * 100}%`;
  origin.style.top = `${center.y / scene.height * 100}%`;
  origin.style.setProperty('--key-width', String(key.width));
  origin.style.setProperty('--keycap-width', `${width / scene.width * 100}cqw`);
  if (key.code === 'Space') origin.style.setProperty('--keycap-scale', '1.35');
  if (resolved.projectionBeamFromKeycap) {
    origin.style.setProperty('--beam', light.released);
    origin.style.setProperty('--beam-shadow', light.pressed);
  }
  const beam = document.createElement('span');
  beam.className = 'key-projection-beam';
  canvas.className = 'projected-keycap';
  canvas.addEventListener('animationend', () => removeProjectionNode(origin), { once: true });
  origin.append(beam, canvas);
  if (layer.childElementCount >= maxProjections) removeProjectionNode(layer.firstElementChild);
  layer.append(origin);
}

export interface CanvasKeyProjection {
  key: KeyPlacement;
  cap: ReturnType<typeof createKeycapProjection>;
  beam: string;
  shadow: string;
  startedAt: number;
}

export function addCanvasKeyProjection(
  projections: CanvasKeyProjection[],
  key: KeyPlacement,
  theme: DeviceThemeInput,
  devicesFacePet: boolean,
  keyboardLayout: KeyboardLayout,
): void {
  const resolved = resolveDeviceTheme(theme);
  const cap = createKeycapProjection(key, resolved, devicesFacePet, keyboardLayout);
  if (projections.length >= maxProjections) releaseCanvas(projections.shift()?.cap.canvas);
  projections.push({
    key,
    cap,
    beam: resolved.projectionBeamFromKeycap ? cap.light.released : '#fff',
    shadow: resolved.projectionBeamFromKeycap ? cap.light.pressed : '#adbac8',
    startedAt: performance.now(),
  });
}

function interpolate(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

function fade(progress: number, peakAt: number, peak: number): number {
  return progress < peakAt
    ? peak * progress / peakAt
    : peak * (1 - progress) / (1 - peakAt);
}

function lightCone(
  ctx: CanvasRenderingContext2D, width: number, height: number, bottomWidth: number, color: string,
): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, -height);
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.42, color);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(-bottomWidth / 2, 0);
  ctx.lineTo(-width / 2, -height);
  ctx.lineTo(width / 2, -height);
  ctx.lineTo(bottomWidth / 2, 0);
  ctx.closePath();
  ctx.fill();
}

export function drawCanvasKeyProjections(
  ctx: CanvasRenderingContext2D, projections: CanvasKeyProjection[], now: number,
): void {
  const duration = 890;
  while (projections.length && now >= projections[0].startedAt + duration) {
    releaseCanvas(projections.shift()?.cap.canvas);
  }

  // All light cones sit below the floating keycaps, as in the CSS version.
  for (const { key, cap, beam, shadow, startedAt } of projections) {
    const age = Math.max(0, now - startedAt);
    const progress = age / duration;
    const opening = Math.min(progress / 0.54, 1);
    const width = scene.width * (0.078 + key.width * 0.00065) * interpolate(0.32, 1, opening);
    const height = scene.width * 0.11 * interpolate(0.05, 1, opening);

    ctx.save();
    ctx.translate(cap.center.x, cap.center.y);
    ctx.globalAlpha = fade(progress, 0.2, 0.95);
    ctx.shadowColor = shadow;
    ctx.shadowBlur = 5;
    lightCone(ctx, width, height, width * 0.12, beam);
    lightCone(ctx, width * 0.46, height, width * 0.06, '#fff');
    if (age < 530) {
      ctx.globalAlpha = 0.95 * (1 - age / 530);
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.ellipse(0, 0, scene.width * 0.018, scene.width * 0.0065, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }

  for (const { key, cap, shadow, startedAt } of projections) {
    const progress = Math.max(0, (now - startedAt) / duration);
    const movement = 1 - (1 - progress) ** 3;
    const scale = interpolate(1, key.code === 'Space' ? 1.35 : 1.8, movement);
    const width = cap.width * scale;
    const height = width * cap.canvas.height / cap.canvas.width;
    const lift = scene.width * 0.1 * movement;
    ctx.save();
    ctx.globalAlpha = fade(progress, 0.17, 0.87);
    ctx.shadowColor = shadow;
    ctx.shadowBlur = 2;
    ctx.drawImage(cap.canvas, cap.center.x - width / 2, cap.center.y - lift - height / 2, width, height);
    ctx.restore();
  }
}
