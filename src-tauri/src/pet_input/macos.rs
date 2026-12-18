use std::{
    cell::{Cell, RefCell},
    ffi::{c_void, CStr},
    process::Command,
    ptr::NonNull,
    time::{Duration, Instant},
};

use objc2_core_foundation::{
    kCFRunLoopCommonModes, CFMachPort, CFRetained, CFRunLoop, CFRunLoopSource,
};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventTapOptions,
    CGEventTapPlacement, CGEventTapProxy, CGEventType,
};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::{MouseButton, PetAction};
use crate::desktop::Desktop;

const MOUSE_INTERVAL: Duration = Duration::from_millis(16);
const HID_REQUEST_LISTEN_EVENT: u32 = 1;
const HID_ACCESS_DENIED: u32 = 1;
const INPUT_MONITORING_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";
const OBSERVED_EVENTS: [CGEventType; 14] = [
    CGEventType::KeyDown,
    CGEventType::KeyUp,
    CGEventType::FlagsChanged,
    CGEventType::MouseMoved,
    CGEventType::LeftMouseDragged,
    CGEventType::RightMouseDragged,
    CGEventType::OtherMouseDragged,
    CGEventType::LeftMouseDown,
    CGEventType::RightMouseDown,
    CGEventType::OtherMouseDown,
    CGEventType::LeftMouseUp,
    CGEventType::RightMouseUp,
    CGEventType::OtherMouseUp,
    CGEventType::ScrollWheel,
];

thread_local! {
    // Setup, synchronous Tauri commands, and the tap all use the main run loop.
    static TAP: RefCell<Option<EventTap>> = const { RefCell::new(None) };
    // No tap can mean either a failed creation or a deliberate pause/exit.
    static LISTEN_REQUESTED: Cell<bool> = const { Cell::new(false) };
    // A deferred retry must not recreate a tap while this session is inactive.
    static SESSION_INACTIVE: Cell<bool> = const { Cell::new(false) };
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InputStatus {
    Running,
    Paused,
    NeedsPermission,
    Unavailable,
    Unsupported,
}

// Resolve the permission functions at runtime so the app can still open before macOS 10.15.
fn listen_api(name: &CStr) -> Option<bool> {
    let address = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
    if address.is_null() {
        return None;
    }
    // Both CoreGraphics functions looked up here have the signature `bool (void)`.
    let call: unsafe extern "C" fn() -> bool = unsafe { std::mem::transmute(address) };
    Some(unsafe { call() })
}

fn listen_access_denied() -> bool {
    let address = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"IOHIDCheckAccess".as_ptr()) };
    if address.is_null() {
        return false;
    }
    let check: unsafe extern "C" fn(u32) -> u32 = unsafe { std::mem::transmute(address) };
    unsafe { check(HID_REQUEST_LISTEN_EVENT) == HID_ACCESS_DENIED }
}

pub fn request_permission() {
    if listen_api(c"CGPreflightListenEventAccess") != Some(false) {
        return;
    }
    // macOS only displays the system consent sheet once per app; once it has been answered,
    // take the user directly to Privacy & Security -> Input Monitoring.
    if listen_access_denied() {
        std::thread::spawn(|| Command::new("open").arg(INPUT_MONITORING_SETTINGS).status());
    } else {
        let _ = listen_api(c"CGRequestListenEventAccess");
    }
}

pub fn sync(app: &AppHandle, paused: bool) -> InputStatus {
    LISTEN_REQUESTED.set(!paused);
    let status = sync_tap(app, paused, false);
    if matches!(status, InputStatus::Unavailable) {
        // Startup and enabling input can also race the session becoming ready.
        unsafe { schedule_pet_input_retry() };
    }
    status
}

pub fn set_session_active(app: &AppHandle, active: bool) {
    SESSION_INACTIVE.set(!active);
    if !active && TAP.take().is_some() {
        PetAction::Reset.emit(app);
    }
}

// Only temporary creation failures warrant a retry. Never request permission
// or undo a pause/shutdown while a deferred check is queued.
pub fn resume(app: &AppHandle, after_wake: bool) -> bool {
    LISTEN_REQUESTED.get() && matches!(sync_tap(app, false, after_wake), InputStatus::Unavailable)
}

fn sync_tap(app: &AppHandle, paused: bool, after_wake: bool) -> InputStatus {
    let paused = paused || SESSION_INACTIVE.get();
    let permission = listen_api(c"CGPreflightListenEventAccess");
    if paused || permission != Some(true) {
        if TAP.take().is_some() {
            PetAction::Reset.emit(app);
        }
        return match permission {
            None => InputStatus::Unsupported,
            Some(_) if paused => InputStatus::Paused,
            Some(_) => InputStatus::NeedsPermission,
        };
    }

    let running = TAP.with_borrow(|tap| {
        tap.as_ref().is_some_and(|tap| {
            if !tap.port.is_valid() || !CGEvent::tap_is_enabled(&tap.port) {
                return false;
            }
            if after_wake {
                // A key-up or the end of a drag may have occurred while asleep.
                tap.state.reset_mouse();
            }
            true
        })
    });
    if running {
        if after_wake {
            PetAction::Reset.emit(app);
        }
        return InputStatus::Running;
    }
    if TAP.take().is_some() {
        PetAction::Reset.emit(app);
    }
    let tap = EventTap::new(app.clone());
    let running = tap.is_some();
    TAP.set(tap);
    if running {
        InputStatus::Running
    } else {
        InputStatus::Unavailable
    }
}

pub fn stop() {
    LISTEN_REQUESTED.set(false);
    TAP.take();
}

struct EventTap {
    port: CFRetained<CFMachPort>,
    source: CFRetained<CFRunLoopSource>,
    state: Box<CallbackState>,
}

impl EventTap {
    fn new(app: AppHandle) -> Option<Self> {
        let run_loop = CFRunLoop::main()?;
        let state = Box::new(CallbackState {
            app,
            mouse_delta: Cell::new((0.0, 0.0)),
            last_mouse: Cell::new(None),
        });
        let mask = OBSERVED_EVENTS
            .iter()
            .fold(0, |mask, event| mask | (1 << event.0));
        // The source runs on the main thread and is invalidated before the boxed state is freed.
        let port = unsafe {
            CGEventTapCreate(
                CGEventTapLocation::SessionEventTap,
                CGEventTapPlacement::TailAppendEventTap,
                CGEventTapOptions::ListenOnly,
                mask,
                tap_callback,
                std::ptr::from_ref(state.as_ref()).cast_mut().cast(),
            )
        }?;
        let port = unsafe { CFRetained::from_raw(port) };
        let Some(source) = CFMachPort::new_run_loop_source(None, Some(&port), 0) else {
            port.invalidate();
            return None;
        };
        let tap = Self {
            port,
            source,
            state,
        };
        run_loop.add_source(Some(&tap.source), unsafe { kCFRunLoopCommonModes });
        CGEvent::tap_enable(&tap.port, true);
        CGEvent::tap_is_enabled(&tap.port).then_some(tap)
    }
}

impl Drop for EventTap {
    fn drop(&mut self) {
        self.source.invalidate();
        self.port.invalidate();
    }
}

extern "C" {
    // AppKit coalesces requests on the main run loop.
    fn schedule_pet_input_retry();
    // CoreGraphics can call the tap without an event when it reports that the tap was disabled.
    fn CGEventTapCreate(
        location: CGEventTapLocation,
        placement: CGEventTapPlacement,
        options: CGEventTapOptions,
        mask: u64,
        callback: unsafe extern "C" fn(
            CGEventTapProxy,
            CGEventType,
            *mut CGEvent,
            *mut c_void,
        ) -> *mut CGEvent,
        state: *mut c_void,
    ) -> Option<NonNull<CFMachPort>>;
}

unsafe extern "C" fn tap_callback(
    _proxy: CGEventTapProxy,
    event_type: CGEventType,
    event: *mut CGEvent,
    state: *mut c_void,
) -> *mut CGEvent {
    let state = unsafe { &*state.cast::<CallbackState>() };
    match event_type {
        CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput => {
            state.reset_mouse();
            PetAction::Reset.emit(&state.app);
            let resumed = listen_api(c"CGPreflightListenEventAccess") == Some(true)
                && TAP.with_borrow(|tap| {
                    tap.as_ref().is_some_and(|tap| {
                        if !tap.port.is_valid() {
                            return false;
                        }
                        CGEvent::tap_enable(&tap.port, true);
                        CGEvent::tap_is_enabled(&tap.port)
                    })
                });
            if !resumed {
                // Recheck even on revocation. Dropping a disabled tap here
                // would free the callback state that is still borrowed.
                unsafe { schedule_pet_input_retry() };
            }
        }
        _ => {
            if let Some(event) = unsafe { event.as_ref() } {
                state.handle(event_type, event);
            }
        }
    }
    event
}

struct CallbackState {
    app: AppHandle,
    mouse_delta: Cell<(f64, f64)>,
    last_mouse: Cell<Option<Instant>>,
}

impl CallbackState {
    fn handle(&self, event_type: CGEventType, event: &CGEvent) {
        if !self.app.state::<Desktop>().input_enabled() {
            self.reset_mouse();
            return;
        }
        match event_type {
            CGEventType::KeyDown | CGEventType::KeyUp | CGEventType::FlagsChanged => {
                self.handle_key(event_type, event);
            }
            CGEventType::MouseMoved
            | CGEventType::LeftMouseDragged
            | CGEventType::RightMouseDragged
            | CGEventType::OtherMouseDragged => {
                let (dx, dy) = self.mouse_delta.get();
                self.mouse_delta.set((
                    dx + CGEvent::integer_value_field(Some(event), CGEventField::MouseEventDeltaX)
                        as f64,
                    dy + CGEvent::integer_value_field(Some(event), CGEventField::MouseEventDeltaY)
                        as f64,
                ));
                let now = Instant::now();
                if self
                    .last_mouse
                    .get()
                    .is_none_or(|last| now.duration_since(last) >= MOUSE_INTERVAL)
                {
                    self.flush_mouse(now);
                }
            }
            CGEventType::ScrollWheel => {
                self.flush_mouse(Instant::now());
            }
            CGEventType::LeftMouseDown
            | CGEventType::RightMouseDown
            | CGEventType::OtherMouseDown => {
                self.flush_mouse(Instant::now());
                if let Some(button) = mouse_button(event_type, event) {
                    PetAction::MouseButton { button, down: true }.emit(&self.app);
                }
            }
            CGEventType::LeftMouseUp | CGEventType::RightMouseUp | CGEventType::OtherMouseUp => {
                if let Some(button) = mouse_button(event_type, event) {
                    PetAction::MouseButton {
                        button,
                        down: false,
                    }
                    .emit(&self.app);
                } else {
                    PetAction::Activity.emit(&self.app);
                }
            }
            _ => PetAction::Activity.emit(&self.app),
        }
    }

    fn handle_key(&self, event_type: CGEventType, event: &CGEvent) {
        if event_type == CGEventType::KeyDown
            && CGEvent::integer_value_field(Some(event), CGEventField::KeyboardEventAutorepeat) != 0
        {
            return;
        }
        let key = CGEvent::integer_value_field(Some(event), CGEventField::KeyboardEventKeycode);
        let Some(code) = key_code(key) else {
            if event_type != CGEventType::KeyUp {
                PetAction::Activity.emit(&self.app);
            }
            return;
        };
        let down = if event_type == CGEventType::FlagsChanged {
            if code == "CapsLock" {
                // Give each Caps Lock toggle a momentary key animation.
                PetAction::Key {
                    code: code.into(),
                    down: true,
                }
                .emit(&self.app);
                false
            } else {
                let flags = CGEvent::flags(Some(event));
                match modifier_pressed(key, flags) {
                    Some(pressed) => pressed,
                    None => return,
                }
            }
        } else {
            event_type == CGEventType::KeyDown
        };
        PetAction::Key {
            code: code.into(),
            down,
        }
        .emit(&self.app);
    }

    fn flush_mouse(&self, now: Instant) {
        let (dx, dy) = self.mouse_delta.replace((0.0, 0.0));
        self.last_mouse.set(Some(now));
        PetAction::Mouse { dx, dy }.emit(&self.app);
    }

    fn reset_mouse(&self) {
        self.mouse_delta.set((0.0, 0.0));
        self.last_mouse.set(None);
    }
}

fn mouse_button(event_type: CGEventType, event: &CGEvent) -> Option<MouseButton> {
    match event_type {
        CGEventType::LeftMouseDown | CGEventType::LeftMouseUp => Some(MouseButton::Left),
        CGEventType::RightMouseDown | CGEventType::RightMouseUp => Some(MouseButton::Right),
        CGEventType::OtherMouseDown | CGEventType::OtherMouseUp
            if CGEvent::integer_value_field(Some(event), CGEventField::MouseEventButtonNumber)
                == 2 =>
        {
            Some(MouseButton::Middle)
        }
        _ => None,
    }
}

fn modifier_pressed(key: i64, flags: CGEventFlags) -> Option<bool> {
    // The low Darwin flag bits identify the side, so releasing one Shift does not release both.
    let mask = match key {
        0x36 => 0x0010, // right Command
        0x37 => 0x0008, // left Command
        0x38 => 0x0002, // left Shift
        0x3a => 0x0020, // left Option
        0x3b => 0x0001, // left Control
        0x3c => 0x0004, // right Shift
        0x3d => 0x0040, // right Option
        0x3e => 0x2000, // right Control
        0x3f => CGEventFlags::MaskSecondaryFn.bits(),
        _ => return None,
    };
    Some(flags.bits() & mask != 0)
}

// Quartz virtual key codes describe physical positions, like the DOM codes the pet uses.
fn key_code(key: i64) -> Option<&'static str> {
    Some(match key {
        0x00 => "KeyA",
        0x01 => "KeyS",
        0x02 => "KeyD",
        0x03 => "KeyF",
        0x04 => "KeyH",
        0x05 => "KeyG",
        0x06 => "KeyZ",
        0x07 => "KeyX",
        0x08 => "KeyC",
        0x09 => "KeyV",
        0x0b => "KeyB",
        0x0c => "KeyQ",
        0x0d => "KeyW",
        0x0e => "KeyE",
        0x0f => "KeyR",
        0x10 => "KeyY",
        0x11 => "KeyT",
        0x12 => "Digit1",
        0x13 => "Digit2",
        0x14 => "Digit3",
        0x15 => "Digit4",
        0x16 => "Digit6",
        0x17 => "Digit5",
        0x18 => "Equal",
        0x19 => "Digit9",
        0x1a => "Digit7",
        0x1b => "Minus",
        0x1c => "Digit8",
        0x1d => "Digit0",
        0x1e => "BracketRight",
        0x1f => "KeyO",
        0x20 => "KeyU",
        0x21 => "BracketLeft",
        0x22 => "KeyI",
        0x23 => "KeyP",
        0x24 => "Enter",
        0x25 => "KeyL",
        0x26 => "KeyJ",
        0x27 => "Quote",
        0x28 => "KeyK",
        0x29 => "Semicolon",
        0x2a => "Backslash",
        0x2b => "Comma",
        0x2c => "Slash",
        0x2d => "KeyN",
        0x2e => "KeyM",
        0x2f => "Period",
        0x30 => "Tab",
        0x31 => "Space",
        0x32 => "Backquote",
        0x33 => "Backspace",
        0x35 => "Escape",
        0x36 => "MetaRight",
        0x37 => "MetaLeft",
        0x38 => "ShiftLeft",
        0x39 => "CapsLock",
        0x3a => "AltLeft",
        0x3b => "ControlLeft",
        0x3c => "ShiftRight",
        0x3d => "AltRight",
        0x3e => "ControlRight",
        0x3f => "Fn",
        0x41 => "NumpadDecimal",
        0x43 => "NumpadMultiply",
        0x45 => "NumpadAdd",
        0x47 => "NumLock",
        0x48 => "AudioVolumeUp",
        0x49 => "AudioVolumeDown",
        0x4a => "AudioVolumeMute",
        0x4b => "NumpadDivide",
        0x4c => "NumpadEnter",
        0x4e => "NumpadSubtract",
        0x52 => "Numpad0",
        0x53 => "Numpad1",
        0x54 => "Numpad2",
        0x55 => "Numpad3",
        0x56 => "Numpad4",
        0x57 => "Numpad5",
        0x58 => "Numpad6",
        0x59 => "Numpad7",
        0x5b => "Numpad8",
        0x5c => "Numpad9",
        0x60 => "F5",
        0x61 => "F6",
        0x62 => "F7",
        0x63 => "F3",
        0x64 => "F8",
        0x65 => "F9",
        0x67 => "F11",
        0x69 => "PrintScreen",
        0x6b => "ScrollLock",
        0x6d => "F10",
        0x6e => "ContextMenu",
        0x6f => "F12",
        0x71 => "Pause",
        0x72 => "Insert",
        0x73 => "Home",
        0x74 => "PageUp",
        0x75 => "Delete",
        0x76 => "F4",
        0x77 => "End",
        0x78 => "F2",
        0x79 => "PageDown",
        0x7a => "F1",
        0x7b => "ArrowLeft",
        0x7c => "ArrowRight",
        0x7d => "ArrowDown",
        0x7e => "ArrowUp",
        _ => return None,
    })
}
