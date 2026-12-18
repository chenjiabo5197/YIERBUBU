#!/bin/bash
# Verify keyboard pixels against direct vector draws and the prop cache against
# a full scene redraw in the system WKWebView. Supply a prior checkout with the
# layered keyboard as the first argument to compare with that renderer as well.
# Run from a checkout with npm dependencies installed and Xcode command line tools.
set -euo pipefail
ref=
if [[ $# -gt 0 ]]; then ref=$(cd "$1" && pwd); fi
cd "$(dirname "$0")/.."
ref=${ref:-$PWD}
work=$(mktemp -d "${TMPDIR:-/tmp}/yierbubu-render.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/reference" "$work/current"
cp -RH "$ref/src" "$work/reference/"
cp -RH src "$work/current/"
# Use the same artwork when comparing an older keyboard renderer. A held
# frame from a retired sprite sheet would otherwise differ from the vector pose.
if [[ ! -f "$work/reference/src/switchPoses.ts" ]]; then
  echo "Reference lacks vector switch poses. Using the current switch animation on both sides." >&2
  cp "$work/current/src/"{characterSwitch,switchPoses}.ts "$work/reference/src/"
fi
if [[ ! -f "$work/reference/src/exitPoses.ts" ]]; then
  echo "Reference lacks vector exit poses. Using the current exit animation on both sides." >&2
  cp "$work/current/src/"{exit,exitPoses}.ts "$work/reference/src/"
fi
for version in reference current; do
  # Expose metadata only in test copies, never in the production bundle.
  # Initialize lazily built layouts as a normal keyboard event would.
  echo "export const testKeys = (layout: KeyboardLayout) => { keyForCode('KeyA', layout); return layouts[layout]!.positions; };" >> "$work/$version/src/keyboard.ts"
  if [[ "$version" == reference ]]; then
    echo 'export { drawKeys as drawUncached };' >> "$work/$version/src/keyboard.ts"
  else
    echo 'export { drawKeyboard as drawUncached };' >> "$work/$version/src/keyboard.ts"
  fi
  cat > "$work/$version/run.ts" <<'TS'
export { drawBearScene } from './src/bearScene';
export { drawCharacterSwitch } from './src/characterSwitch';
export { drawExit } from './src/exit';
export { drawUncached as paintKeys, keyForCode, keyPoint, testKeys } from './src/keyboard';
export { mouseHomeFor } from './src/mouse';
export { fishingChairMotion } from './src/fishingChairMotion';
TS
  if [[ "$version" == current ]]; then
    echo "export const scratchPixels = () => { const c = keyboardLayer?.scratch.canvas; return c ? c.width * c.height : 0; };" >> "$work/$version/src/keyboard.ts"
    echo 'export const basePixels = () => keyboardLayer ? keyboardLayer.bitmap.width * keyboardLayer.bitmap.height : 0;' >> "$work/$version/src/keyboard.ts"
    cat >> "$work/$version/run.ts" <<'TS'
export { scratchPixels, basePixels, isMainTypingKey, keyPosition } from './src/keyboard';
export { releaseInteractionLayers } from './src/bearScene';
export { drawEntrance } from './src/entrance';
export { switchHoldUntil } from './src/characterSwitch';
export { exitHoldUntil } from './src/exit';
TS
  fi
  node_modules/.bin/esbuild "$work/$version/run.ts" --bundle --format=iife \
    --global-name="$version" --outfile="$work/$version.js" --log-level=warning
done
{
  echo '<!doctype html><meta charset="utf-8"><body>'
  for script in "$work/reference.js" "$work/current.js" scripts/render-pixels.js; do
    echo '<script>'
    cat "$script"
    echo '</script>'
  done
} > "$work/test.html"
cat > "$work/check.m" <<'OBJC'
#import <WebKit/WebKit.h>
@interface Check : NSObject<WKNavigationDelegate>
@end
@implementation Check
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
  NSLog(@"WebKit content process terminated");
  exit(1);
}
- (void)webView:(WKWebView *)view didFinishNavigation:(WKNavigation *)navigation {
  [view evaluateJavaScript:@"document.body.textContent.slice(0, 1200)" completionHandler:^(id result, NSError *error) {
    NSLog(@"%@", error ?: result);
    exit(!error && [result hasPrefix:@"PASS "] ? 0 : 1);
  }];
}
@end
int main(int argc, const char **argv) {
  [NSApplication sharedApplication];
  __attribute__((objc_precise_lifetime)) WKWebView *view = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 100, 100)];
  __attribute__((objc_precise_lifetime)) Check *check = [Check new];
  view.navigationDelegate = check;
  NSURL *file = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]];
  [view loadFileURL:file allowingReadAccessToURL:file];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 420 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
    NSLog(@"Render check timed out");
    exit(1);
  });
  [NSApp run];
  return 1;
}
OBJC
clang -fobjc-arc -framework Cocoa -framework WebKit "$work/check.m" -o "$work/check"
"$work/check" "$work/test.html"
