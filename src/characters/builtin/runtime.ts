import {
  drawBearScene, drawSceneChair, releaseInteractionLayers,
  type Character, type HeadHitArea, type PawMotion, type Workstation,
} from '../../bearScene';
import { drawCheekPinchFrame } from '../../cheekPinch';
import { drawCheekRubFrame } from '../../cheekRub';
import { drawCharacterSwitch, switchHoldUntil } from '../../characterSwitch';
import { smoothStep } from '../../drawUtils';
import { resolveAirPodsMaxColor } from '../../accessories';
import { drawEntrance, entranceMs } from '../../entrance';
import { drawExit, exitHoldUntil, exitMs } from '../../exit';
import { drawHeadphoneTransitionFrame } from '../../headphones';
import { drawHeadStackFrame } from '../../headStack';
import { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from '../../fishing';
import { fishingChairMotion, fishingEnterMs, fishingHandoff } from '../../fishingChairMotion';
import type { DeskIdlePose } from '../../idleActions';
import { drawMakeupFrame } from '../../makeup';
import { drawStretchFrame } from '../../stretch';
import { stretchChairMotion } from '../../stretchMotion';
import { COOL_DEVICE_THEME, WARM_DEVICE_THEME } from '../deviceTheme';
import { allocateRuntimeInstanceId } from '../runtime';
import type {
  DeviceTheme, HitRegion, MemberFrame, MemberInfo, MemberTransitionFrame, PackRuntime,
} from '../types';
import { BUILTIN_BUBU_ACTIONS, BUILTIN_HANDOFFS, BUILTIN_YIER_ACTIONS } from './actions';
import { BUILTIN_MEMBER_BUBU, BUILTIN_MEMBER_YIER, BUILTIN_PACK_ID } from './catalog';

const fishingCycleStartMs = fishingEnterMs * fishingHandoff;
const fishingEntryOffsetMs = 62;

function builtinMemberToLegacyCharacter(memberId: string): Character {
  if (memberId === BUILTIN_MEMBER_BUBU) return '布布';
  if (memberId === BUILTIN_MEMBER_YIER) return '一二';
  throw new Error(`Unknown builtin memberId: ${memberId}`);
}

function headHitAreaToRegions(area: HeadHitArea | null | undefined): readonly HitRegion[] {
  if (!area) return [];
  const regions: HitRegion[] = [];
  // Keep cheek before head so top-most hit search matches existing priority.
  if (area.cheek) {
    regions.push({ id: 'cheek', path: area.cheek, transform: area.transform });
  }
  regions.push({ id: 'head', path: area.path, transform: area.transform });
  return regions;
}

export function createBuiltinPackRuntime(): PackRuntime {
  const instanceId = allocateRuntimeInstanceId();
  const members: readonly [MemberInfo, MemberInfo] = [
    { id: BUILTIN_MEMBER_YIER, name: '一二', actions: BUILTIN_YIER_ACTIONS },
    { id: BUILTIN_MEMBER_BUBU, name: '布布', actions: BUILTIN_BUBU_ACTIONS },
  ];

  function deviceThemeFor(memberId: string): DeviceTheme {
    return memberId === BUILTIN_MEMBER_BUBU ? COOL_DEVICE_THEME : WARM_DEVICE_THEME;
  }

  function transitionHoldUntil(transition: MemberTransitionFrame): number {
    if (transition.kind === 'handoff') return switchHoldUntil(transition.elapsedMs);
    if (transition.kind === 'exit') return exitHoldUntil(transition.elapsedMs);
    return 0;
  }

  function drawMember(ctx: CanvasRenderingContext2D, frame: MemberFrame): readonly HitRegion[] {
    const character = builtinMemberToLegacyCharacter(frame.memberId);
    const workstation = frame.workstation as Workstation;
    const leftPaw = frame.leftPaw as PawMotion | null;
    const rightPaw = frame.rightPaw as PawMotion | null;

    // 1. Exclusive transitions (exit / entrance / handoff)
    if (frame.transition) {
      if (frame.transition.kind === 'exit') {
        drawExit(ctx, Math.min(frame.transition.elapsedMs, exitMs), character, workstation);
        return [];
      }
      if (frame.transition.kind === 'entrance') {
        drawEntrance(ctx, Math.min(frame.transition.elapsedMs, entranceMs), character, workstation);
        return [];
      }
      const from = builtinMemberToLegacyCharacter(frame.transition.fromMemberId);
      const to = builtinMemberToLegacyCharacter(frame.transition.toMemberId);
      drawCharacterSwitch(ctx, frame.transition.elapsedMs, from, to, frame.facing, workstation);
      return [];
    }

    // 1.5 Headphone put-on / take-off transition (uses both bear arms cleanly)
    const hp = frame.headphones ?? null;
    const hpColor = hp ? resolveAirPodsMaxColor(character, hp.color) : null;
    if (hp?.kind === 'transition') {
      return headHitAreaToRegions(
        drawHeadphoneTransitionFrame(ctx, workstation, character, hp.progress, hp.reverse, hpColor),
      );
    }
    const wearingHeadphones = hpColor !== null;

    // 2. Exclusive cheek pinch gesture
    if (frame.cheekPinch && frame.cheekPinch.amount > 0) {
      return headHitAreaToRegions(
        drawCheekPinchFrame(ctx, workstation, character, frame.cheekPinch, wearingHeadphones, hpColor),
      );
    }

    // 3. Dedicated desk idle renderers
    const deskIdle = (frame.deskIdle ?? null) as DeskIdlePose | null;
    if (deskIdle?.kind === 'headStack') {
      drawHeadStackFrame(ctx, workstation, character, deskIdle.pose, hpColor);
      return [];
    }
    if (deskIdle?.kind === 'makeup') {
      return headHitAreaToRegions(drawMakeupFrame(ctx, workstation, deskIdle.pose));
    }
    if (deskIdle?.kind === 'cheekRub') {
      const offsetY = frame.sceneOffsetY ?? 0;
      if (offsetY !== 0) {
        ctx.save();
        ctx.translate(0, offsetY);
        const area = drawCheekRubFrame(ctx, workstation, character, deskIdle.pose);
        ctx.restore();
        return headHitAreaToRegions(area);
      }
      return headHitAreaToRegions(drawCheekRubFrame(ctx, workstation, character, deskIdle.pose));
    }
    if (deskIdle?.kind === 'stretch') {
      const { artwork, chairMs } = deskIdle.pose;
      const chair = stretchChairMotion(chairMs);
      const area = artwork
        ? drawStretchFrame(ctx, workstation, character, artwork, chair)
        : drawBearScene(ctx, leftPaw, rightPaw, workstation, character, frame.facing, frame.headRub, frame.sweat, chair);
      return headHitAreaToRegions(area);
    }

    // 4. Fishing (chair swivel + fishing frame + exit crossfade)
    const fishing = frame.fishing;
    if (fishing && fishing.amount > 0) {
      if (fishing.amount >= fishingHandoff) {
        const entryTime = fishingEntryFrame * fishingFrameMs;
        const elapsed = entryTime + fishingEntryOffsetMs + Math.max(0, fishing.elapsedMs - fishingCycleStartMs);
        const titleOpacity = smoothStep((fishing.amount - 0.82) / 0.18);
        drawSceneChair(ctx, character, { swivel: 1 });
        let area = drawFishingFrame(ctx, character, elapsed, titleOpacity);
        const exitFrom = Math.min(1, fishing.elapsedMs / fishingEnterMs);
        if (fishing.exiting && fishing.amount < exitFrom && exitFrom > fishingHandoff) {
          ctx.save();
          ctx.globalAlpha = smoothStep((exitFrom - fishing.amount) / (exitFrom - fishingHandoff));
          area = drawFishingFrame(ctx, character, entryTime, 0);
          ctx.restore();
        }
        return headHitAreaToRegions(area);
      }
      const area = drawBearScene(
        ctx, leftPaw, rightPaw, workstation, character, frame.facing,
        frame.headRub, frame.sweat,
        fishingChairMotion(fishing.amount),
        1, null, false, frame.gazeOffset, frame.typingOffset,
      );
      return headHitAreaToRegions(area);
    }

    // 5. Base sit / typing / mouse / headRub / inline desk idles (phone, tea, boba, noodle, drumstick, whistle, nosePick, sleep)
    const area = drawBearScene(
      ctx, leftPaw, rightPaw, workstation, character, frame.facing, frame.headRub, frame.sweat,
      undefined, 1, deskIdle, false, deskIdle ? undefined : frame.gazeOffset, frame.typingOffset,
      frame.cleanFrame ?? true, wearingHeadphones, hpColor, frame.typingExpression,
    );
    return headHitAreaToRegions(area);
  }

  return {
    id: BUILTIN_PACK_ID,
    instanceId,
    members,
    handoffs: BUILTIN_HANDOFFS,
    deviceThemeFor,
    drawMember,
    transitionHoldUntil,
    releaseLayers(keepKeyboard = false) {
      releaseInteractionLayers(keepKeyboard);
    },
    dispose() {
      releaseInteractionLayers(false);
    },
  };
}
