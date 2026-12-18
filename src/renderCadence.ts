// Keep phase across fractional refresh intervals (e.g. 90 Hz), without
// scheduling catch-up frames after a stall. New presses bypass the gate.
export class MotionCadence {
  private next = 0;
  private urgent = false;

  input(): void {
    this.urgent = true;
  }

  reset(): void {
    this.next = 0;
    this.urgent = false;
  }

  due(time: number, lowPower: boolean): boolean {
    const interval = 1000 / (lowPower ? 30 : 60);
    // A key arriving just after a delayed vsync must not shift every
    // subsequent deadline. Rephase only if it actually preempts a wait.
    const early = this.next - time > 5;
    if (early && !this.urgent) return false;
    this.urgent = false;
    if (!this.next || early || time - this.next >= interval) this.next = time;
    this.next += interval;
    return true;
  }
}

export function idleInterval(normalMs: number, sleeping: boolean, lowPower: boolean): number {
  if (sleeping) return lowPower ? 125 : 67;
  return lowPower ? 67 : normalMs;
}
