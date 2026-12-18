use std::{
    cell::Cell,
    collections::HashMap,
    io,
    sync::{mpsc, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use tao::keyboard::KeyCode;
use tauri::{AppHandle, Manager};
use windows::{
    core::{w, Error, PCWSTR},
    Win32::{
        Devices::HumanInterfaceDevice::{
            HID_USAGE_GENERIC_KEYBOARD, HID_USAGE_GENERIC_MOUSE, HID_USAGE_PAGE_GENERIC,
        },
        Foundation::{ERROR_CLASS_ALREADY_EXISTS, HANDLE, HWND, LPARAM, LRESULT, WPARAM},
        System::{
            Power::{
                RegisterSuspendResumeNotification, UnregisterSuspendResumeNotification,
                HPOWERNOTIFY,
            },
            RemoteDesktop::{
                WTSRegisterSessionNotification, WTSUnRegisterSessionNotification,
                NOTIFY_FOR_THIS_SESSION,
            },
            Threading::GetCurrentThreadId,
        },
        UI::{
            Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
            Input::{
                GetRawInputData,
                KeyboardAndMouse::{MapVirtualKeyW, MAPVK_VK_TO_VSC_EX, VK_NUMLOCK, VK_SHIFT},
                RegisterRawInputDevices, HRAWINPUT, MOUSE_MOVE_ABSOLUTE, MOUSE_VIRTUAL_DESKTOP,
                RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RAWKEYBOARD, RAWMOUSE, RIDEV_DEVNOTIFY,
                RIDEV_INPUTSINK, RIDEV_REMOVE, RID_INPUT, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE,
            },
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
                GetSystemMetrics, KillTimer, PostMessageW, PostThreadMessageW, RegisterClassW,
                SetTimer, UnregisterClassW, DEVICE_NOTIFY_WINDOW_HANDLE,
                EVENT_SYSTEM_DESKTOPSWITCH, GIDC_REMOVAL, HWND_MESSAGE, MSG,
                PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, RIM_INPUTSINK,
                RI_KEY_BREAK, RI_KEY_E0, RI_KEY_E1, RI_MOUSE_BUTTON_4_DOWN, RI_MOUSE_BUTTON_5_DOWN,
                RI_MOUSE_HWHEEL, RI_MOUSE_LEFT_BUTTON_DOWN, RI_MOUSE_LEFT_BUTTON_UP,
                RI_MOUSE_MIDDLE_BUTTON_DOWN, RI_MOUSE_MIDDLE_BUTTON_UP, RI_MOUSE_RIGHT_BUTTON_DOWN,
                RI_MOUSE_RIGHT_BUTTON_UP, RI_MOUSE_WHEEL, SM_CXSCREEN, SM_CXVIRTUALSCREEN,
                SM_CYSCREEN, SM_CYVIRTUALSCREEN, WINEVENT_OUTOFCONTEXT, WM_APP, WM_INPUT,
                WM_INPUT_DEVICE_CHANGE, WM_POWERBROADCAST, WM_QUIT, WM_TIMER, WM_WTSSESSION_CHANGE,
                WNDCLASSW, WTS_CONSOLE_CONNECT, WTS_CONSOLE_DISCONNECT, WTS_REMOTE_CONNECT,
                WTS_REMOTE_DISCONNECT, WTS_SESSION_LOCK, WTS_SESSION_LOGOFF, WTS_SESSION_UNLOCK,
            },
        },
    },
};

use super::{MouseButton, PetAction};
use crate::desktop::Desktop;

const MOUSE_INTERVAL: Duration = Duration::from_millis(16);
const MOUSE_TIMER: usize = 1;
const WTS_RETRY_TIMER: usize = 2;
const WTS_RETRY_INTERVAL_MS: u32 = 2_000;
const WTS_MAX_RETRIES: u8 = 15;
const WM_RESET_INPUT: u32 = WM_APP + 1;
const RESET_GATE_TTL: Duration = Duration::from_secs(60 * 60);
const INPUT_WINDOW_CLASS: PCWSTR = w!("YierBubuPetInput");

thread_local! {
    static INPUT_WINDOW: Cell<Option<HWND>> = const { Cell::new(None) };
}

fn should_reset_for_session_change(event: u32) -> bool {
    matches!(
        event,
        WTS_CONSOLE_CONNECT
            | WTS_CONSOLE_DISCONNECT
            | WTS_REMOTE_CONNECT
            | WTS_REMOTE_DISCONNECT
            | WTS_SESSION_LOGOFF
            | WTS_SESSION_LOCK
            | WTS_SESSION_UNLOCK
    )
}

fn should_reset_for_power_broadcast(event: u32) -> bool {
    matches!(
        event,
        PBT_APMSUSPEND | PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND
    )
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let should_reset = match msg {
        WM_WTSSESSION_CHANGE => should_reset_for_session_change(wparam.0 as u32),
        WM_POWERBROADCAST => should_reset_for_power_broadcast(wparam.0 as u32),
        _ => false,
    };
    if should_reset {
        let _ = unsafe { PostMessageW(Some(hwnd), WM_RESET_INPUT, WPARAM(0), LPARAM(0)) };
    }
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

unsafe extern "system" fn desktop_switch_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    _hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    if event != EVENT_SYSTEM_DESKTOPSWITCH {
        return;
    }
    INPUT_WINDOW.with(|slot| {
        if let Some(hwnd) = slot.get() {
            let _ = unsafe { PostMessageW(Some(hwnd), WM_RESET_INPUT, WPARAM(0), LPARAM(0)) };
        }
    });
}

fn create_input_window() -> windows::core::Result<HWND> {
    let class = WNDCLASSW {
        lpfnWndProc: Some(wnd_proc),
        lpszClassName: INPUT_WINDOW_CLASS,
        ..Default::default()
    };
    if unsafe { RegisterClassW(&class) } == 0 {
        let error = Error::from_thread();
        if error.code() != ERROR_CLASS_ALREADY_EXISTS.to_hresult() {
            return Err(error);
        }
    }
    unsafe {
        CreateWindowExW(
            Default::default(),
            INPUT_WINDOW_CLASS,
            PCWSTR::null(),
            Default::default(),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            None,
            None,
        )
    }
}

struct SessionWatchers {
    window: HWND,
    wts_registered: bool,
    wts_retry_timer: bool,
    wts_retries_left: u8,
    power_notify: Option<HPOWERNOTIFY>,
    desktop_switch_hook: Option<HWINEVENTHOOK>,
}

impl SessionWatchers {
    fn install(window: HWND) -> Self {
        INPUT_WINDOW.with(|slot| slot.set(Some(window)));
        let mut watchers = Self {
            window,
            wts_registered: false,
            wts_retry_timer: false,
            wts_retries_left: WTS_MAX_RETRIES,
            power_notify: None,
            desktop_switch_hook: None,
        };
        match unsafe { WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION) } {
            Ok(()) => {
                watchers.wts_registered = true;
            }
            Err(error) => {
                // Autostart can race TermService initialization; retry on the input message loop.
                watchers.wts_retry_timer =
                    unsafe { SetTimer(Some(window), WTS_RETRY_TIMER, WTS_RETRY_INTERVAL_MS, None) }
                        != 0;
                if !watchers.wts_retry_timer {
                    eprintln!("failed to register Windows session notifications: {error}");
                }
            }
        }
        match unsafe {
            RegisterSuspendResumeNotification(HANDLE(window.0), DEVICE_NOTIFY_WINDOW_HANDLE)
        } {
            Ok(handle) => {
                watchers.power_notify = Some(handle);
            }
            Err(error) => {
                eprintln!("failed to register Windows power notifications: {error}");
            }
        }
        let hook = unsafe {
            SetWinEventHook(
                EVENT_SYSTEM_DESKTOPSWITCH,
                EVENT_SYSTEM_DESKTOPSWITCH,
                None,
                Some(desktop_switch_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        if !hook.is_invalid() {
            watchers.desktop_switch_hook = Some(hook);
        }
        watchers
    }

    fn retry_wts_registration(&mut self) {
        match unsafe { WTSRegisterSessionNotification(self.window, NOTIFY_FOR_THIS_SESSION) } {
            Ok(()) => {
                self.wts_registered = true;
                self.cancel_wts_retry_timer();
            }
            Err(error) => {
                self.wts_retries_left = self.wts_retries_left.saturating_sub(1);
                if self.wts_retries_left == 0 {
                    eprintln!("failed to register Windows session notifications: {error}");
                    self.cancel_wts_retry_timer();
                }
            }
        }
    }

    fn cancel_wts_retry_timer(&mut self) {
        if std::mem::take(&mut self.wts_retry_timer) {
            let _ = unsafe { KillTimer(Some(self.window), WTS_RETRY_TIMER) };
        }
    }
}

impl Drop for SessionWatchers {
    fn drop(&mut self) {
        self.cancel_wts_retry_timer();
        if let Some(hook) = self.desktop_switch_hook.take() {
            let _ = unsafe { UnhookWinEvent(hook) };
        }
        if let Some(handle) = self.power_notify.take() {
            let _ = unsafe { UnregisterSuspendResumeNotification(handle) };
        }
        if self.wts_registered {
            let _ = unsafe { WTSUnRegisterSessionNotification(self.window) };
            self.wts_registered = false;
        }
        INPUT_WINDOW.with(|slot| slot.set(None));
    }
}

/// Guards against Windows `GetMessageW` dequeuing a posted `WM_RESET_INPUT`
/// ahead of older hardware `WM_INPUT` messages already sitting in the queue.
struct ResetGate {
    tick: u32,
    recorded_at: Instant,
}

impl ResetGate {
    fn record(slot: &mut Option<Self>, tick: u32, now: Instant) {
        let should_update = match slot.as_ref() {
            Some(existing)
                if now.saturating_duration_since(existing.recorded_at) < RESET_GATE_TTL =>
            {
                (tick.wrapping_sub(existing.tick) as i32) >= 0
            }
            _ => true,
        };
        if should_update {
            *slot = Some(Self {
                tick,
                recorded_at: now,
            });
        }
    }

    fn should_drop(slot: &mut Option<Self>, message_tick: u32, now: Instant) -> bool {
        let Some(gate) = slot.as_ref() else {
            return false;
        };
        if now.saturating_duration_since(gate.recorded_at) >= RESET_GATE_TTL {
            *slot = None;
            return false;
        }
        if (message_tick.wrapping_sub(gate.tick) as i32) <= 0 {
            return true;
        }
        *slot = None;
        false
    }
}

const MOUSE_ACTIVATE: u32 = RI_MOUSE_LEFT_BUTTON_DOWN
    | RI_MOUSE_RIGHT_BUTTON_DOWN
    | RI_MOUSE_MIDDLE_BUTTON_DOWN
    | RI_MOUSE_BUTTON_4_DOWN
    | RI_MOUSE_BUTTON_5_DOWN
    | RI_MOUSE_WHEEL
    | RI_MOUSE_HWHEEL;
const MOUSE_BUTTON_MASK: u32 = RI_MOUSE_LEFT_BUTTON_DOWN
    | RI_MOUSE_LEFT_BUTTON_UP
    | RI_MOUSE_RIGHT_BUTTON_DOWN
    | RI_MOUSE_RIGHT_BUTTON_UP
    | RI_MOUSE_MIDDLE_BUTTON_DOWN
    | RI_MOUSE_MIDDLE_BUTTON_UP;
const MOUSE_BUTTON_FLAGS: [(u32, MouseButton, bool); 6] = [
    (RI_MOUSE_LEFT_BUTTON_DOWN, MouseButton::Left, true),
    (RI_MOUSE_LEFT_BUTTON_UP, MouseButton::Left, false),
    (RI_MOUSE_RIGHT_BUTTON_DOWN, MouseButton::Right, true),
    (RI_MOUSE_RIGHT_BUTTON_UP, MouseButton::Right, false),
    (RI_MOUSE_MIDDLE_BUTTON_DOWN, MouseButton::Middle, true),
    (RI_MOUSE_MIDDLE_BUTTON_UP, MouseButton::Middle, false),
];

pub struct PetInput {
    thread_id: u32,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl PetInput {
    pub fn start(app: AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let (ready, started) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("pet-input".into())
            .spawn(move || {
                // A message-only window can receive Raw Input and session/power notifications
                // without participating in focus or painting.
                let window = match create_input_window() {
                    Ok(window) => window,
                    Err(error) => {
                        let _ = ready.send(Err(error));
                        return;
                    }
                };
                let devices = |target, flags| {
                    [HID_USAGE_GENERIC_KEYBOARD, HID_USAGE_GENERIC_MOUSE].map(|usage| {
                        RAWINPUTDEVICE {
                            usUsagePage: HID_USAGE_PAGE_GENERIC,
                            usUsage: usage,
                            dwFlags: flags,
                            hwndTarget: target,
                        }
                    })
                };
                let size = size_of::<RAWINPUTDEVICE>() as u32;
                let registration = unsafe {
                    RegisterRawInputDevices(
                        &devices(window, RIDEV_INPUTSINK | RIDEV_DEVNOTIFY),
                        size,
                    )
                };
                match registration {
                    Ok(()) => {
                        let mut watchers = SessionWatchers::install(window);
                        let thread_id = unsafe { GetCurrentThreadId() };
                        if ready.send(Ok(thread_id)).is_ok() {
                            let desktop = app.state::<Desktop>();
                            InputState::new(app.clone(), window).run(&desktop, &mut watchers);
                        }
                        drop(watchers);
                        let _ = unsafe {
                            RegisterRawInputDevices(&devices(HWND::default(), RIDEV_REMOVE), size)
                        };
                    }
                    Err(error) => {
                        let _ = ready.send(Err(error));
                    }
                }
                let _ = unsafe { DestroyWindow(window) };
                let _ = unsafe { UnregisterClassW(INPUT_WINDOW_CLASS, None) };
            })?;
        Ok(Self {
            thread_id: started.recv()??,
            worker: Mutex::new(Some(worker)),
        })
    }

    pub fn stop(&self) {
        let worker = self.worker.lock().unwrap().take();
        if let Some(worker) = worker {
            if unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) }.is_ok()
                || worker.is_finished()
            {
                let _ = worker.join();
            }
        }
    }
}

struct InputState {
    app: AppHandle,
    window: HWND,
    mouse_delta: (f64, f64),
    last_mouse: Option<Instant>,
    mouse_timer: bool,
    absolute_positions: HashMap<usize, (i32, i32)>,
    reset_gate: Option<ResetGate>,
}

impl InputState {
    fn new(app: AppHandle, window: HWND) -> Self {
        Self {
            app,
            window,
            mouse_delta: (0.0, 0.0),
            last_mouse: None,
            mouse_timer: false,
            absolute_positions: HashMap::new(),
            reset_gate: None,
        }
    }

    fn run(&mut self, desktop: &Desktop, watchers: &mut SessionWatchers) {
        let mut message = MSG::default();
        loop {
            let result = unsafe { GetMessageW(&mut message, None, 0, 0) }.0;
            if result <= 0 {
                if result < 0 {
                    eprintln!(
                        "failed to receive Windows input: {}",
                        io::Error::last_os_error()
                    );
                    self.send(PetAction::Reset);
                }
                return;
            }
            match message.message {
                WM_INPUT => {
                    let background = (message.wParam.0 & 0xff) as u32 == RIM_INPUTSINK;
                    if !ResetGate::should_drop(&mut self.reset_gate, message.time, Instant::now())
                        && desktop.input_enabled()
                    {
                        self.handle_raw_input(HRAWINPUT(message.lParam.0 as _), background);
                    } else {
                        self.reset_mouse();
                    }
                    if !background {
                        // Foreground Raw Input messages require DefWindowProcW for cleanup.
                        unsafe {
                            DefWindowProcW(
                                message.hwnd,
                                message.message,
                                message.wParam,
                                message.lParam,
                            );
                        }
                    }
                }
                WM_INPUT_DEVICE_CHANGE if message.wParam.0 == GIDC_REMOVAL as usize => {
                    self.reset_input(message.time);
                }
                WM_RESET_INPUT => {
                    self.reset_input(message.time);
                }
                WM_TIMER if message.wParam.0 == MOUSE_TIMER && self.mouse_timer => {
                    if desktop.input_enabled() {
                        self.flush_mouse();
                    } else {
                        self.reset_mouse();
                    }
                }
                WM_TIMER if message.wParam.0 == WTS_RETRY_TIMER && watchers.wts_retry_timer => {
                    watchers.retry_wts_registration();
                }
                _ => {
                    unsafe { DispatchMessageW(&message) };
                }
            }
        }
    }

    fn handle_raw_input(&mut self, input: HRAWINPUT, background: bool) {
        let mut data = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = unsafe {
            GetRawInputData(
                input,
                RID_INPUT,
                Some((&mut data as *mut RAWINPUT).cast()),
                &mut size,
                size_of::<RAWINPUTHEADER>() as u32,
            )
        };
        if !(size_of::<RAWINPUTHEADER>() as u32..=size_of::<RAWINPUT>() as u32).contains(&read) {
            return;
        }
        match data.header.dwType {
            kind if kind == RIM_TYPEKEYBOARD.0 => {
                self.handle_key(unsafe { data.data.keyboard }, background);
            }
            kind if kind == RIM_TYPEMOUSE.0 => {
                self.handle_mouse(data.header.hDevice.0 as usize, unsafe { data.data.mouse });
            }
            _ => {}
        }
    }

    fn handle_key(&self, key: RAWKEYBOARD, background: bool) {
        let down = u32::from(key.Flags) & RI_KEY_BREAK == 0;
        // The DOM handles foreground presses. A release can finish a background hold.
        if down && !background {
            return;
        }
        // Windows can report a fake key when a keyboard's input buffer overflows.
        if key.MakeCode == 0xff || key.VKey == 0xff {
            return;
        }
        let extension = if u32::from(key.Flags) & RI_KEY_E0 != 0 {
            0xe000
        } else if u32::from(key.Flags) & RI_KEY_E1 != 0 {
            0xe100
        } else {
            0
        };
        let scancode = if key.MakeCode == 0 {
            unsafe { MapVirtualKeyW(u32::from(key.VKey), MAPVK_VK_TO_VSC_EX) }
        } else {
            u32::from(key.MakeCode) | extension
        };
        // Pause and Print Screen arrive with a synthetic modifier prefix.
        if matches!(scancode, 0xe11d | 0xe02a) {
            return;
        }
        let code = if key.VKey == VK_NUMLOCK.0 {
            KeyCode::NumLock
        } else {
            KeyCode::from_scancode(scancode)
        };
        if key.VKey == VK_SHIFT.0
            && matches!(
                code,
                KeyCode::NumpadDecimal
                    | KeyCode::Numpad0
                    | KeyCode::Numpad1
                    | KeyCode::Numpad2
                    | KeyCode::Numpad3
                    | KeyCode::Numpad4
                    | KeyCode::Numpad5
                    | KeyCode::Numpad6
                    | KeyCode::Numpad7
                    | KeyCode::Numpad8
                    | KeyCode::Numpad9
            )
        {
            // Shift with a numpad key can insert a fake Shift event with the numpad scan code.
            return;
        }
        let code = match code {
            KeyCode::SuperLeft => "MetaLeft".into(),
            KeyCode::SuperRight => "MetaRight".into(),
            KeyCode::Unidentified(_) => {
                if background {
                    self.send(PetAction::Activity);
                }
                return;
            }
            code => code.to_string(),
        };
        self.send(PetAction::BackgroundKey { code, down });
    }

    fn handle_mouse(&mut self, device: usize, mouse: RAWMOUSE) {
        let flags = u32::from(unsafe { mouse.Anonymous.Anonymous.usButtonFlags });
        let (dx, dy) = self.mouse_movement(device, &mouse);
        self.mouse_delta.0 += dx;
        self.mouse_delta.1 += dy;

        let moved = dx != 0.0 || dy != 0.0;
        let has_button = flags & MOUSE_BUTTON_MASK != 0;
        if flags & MOUSE_ACTIVATE != 0
            || (moved
                && self
                    .last_mouse
                    .is_none_or(|last| last.elapsed() >= MOUSE_INTERVAL))
        {
            self.flush_mouse();
        } else if moved {
            if !self.mouse_timer {
                self.mouse_timer = unsafe {
                    SetTimer(
                        Some(self.window),
                        MOUSE_TIMER,
                        MOUSE_INTERVAL.as_millis() as u32,
                        None,
                    )
                } != 0;
                if !self.mouse_timer {
                    self.flush_mouse();
                }
            }
        } else if flags != 0 && !has_button {
            self.send(PetAction::Activity);
        }

        if has_button {
            for (flag, button, down) in MOUSE_BUTTON_FLAGS {
                if flags & flag != 0 {
                    self.send(PetAction::MouseButton { button, down });
                }
            }
        }
    }

    fn mouse_movement(&mut self, device: usize, mouse: &RAWMOUSE) -> (f64, f64) {
        let (x, y) = (mouse.lLastX, mouse.lLastY);
        if mouse.usFlags.0 & MOUSE_MOVE_ABSOLUTE.0 == 0 {
            return (f64::from(x), f64::from(y));
        }
        let Some((previous_x, previous_y)) = self.absolute_positions.insert(device, (x, y)) else {
            return (0.0, 0.0);
        };
        let (width_metric, height_metric) = if mouse.usFlags.0 & MOUSE_VIRTUAL_DESKTOP.0 != 0 {
            (SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN)
        } else {
            (SM_CXSCREEN, SM_CYSCREEN)
        };
        let width = f64::from(unsafe { GetSystemMetrics(width_metric) });
        let height = f64::from(unsafe { GetSystemMetrics(height_metric) });
        (
            (f64::from(x) - f64::from(previous_x)) * width / 65535.0,
            (f64::from(y) - f64::from(previous_y)) * height / 65535.0,
        )
    }

    fn send(&self, action: PetAction) {
        action.emit(&self.app);
    }

    fn reset_input(&mut self, message_tick: u32) {
        ResetGate::record(&mut self.reset_gate, message_tick, Instant::now());
        self.reset_mouse();
        self.send(PetAction::Reset);
    }

    fn flush_mouse(&mut self) {
        self.cancel_mouse_timer();
        let (dx, dy) = std::mem::take(&mut self.mouse_delta);
        self.last_mouse = Some(Instant::now());
        self.send(PetAction::Mouse { dx, dy });
    }

    fn reset_mouse(&mut self) {
        self.cancel_mouse_timer();
        self.mouse_delta = (0.0, 0.0);
        self.last_mouse = None;
        self.absolute_positions.clear();
    }

    fn cancel_mouse_timer(&mut self) {
        if std::mem::take(&mut self.mouse_timer) {
            let _ = unsafe { KillTimer(Some(self.window), MOUSE_TIMER) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::{
        PeekMessageW, SendMessageW, PM_REMOVE, WTS_SESSION_LOGON, WTS_SESSION_REMOTE_CONTROL,
    };

    fn drain_reset_messages(window: HWND) -> usize {
        let mut count = 0;
        let mut msg = MSG::default();
        while unsafe {
            PeekMessageW(&mut msg, Some(window), WM_RESET_INPUT, WM_RESET_INPUT, PM_REMOVE)
        }
        .as_bool()
        {
            count += 1;
        }
        count
    }

    #[test]
    fn session_and_power_event_filters_match_expected_events() {
        for event in [
            WTS_CONSOLE_CONNECT,
            WTS_CONSOLE_DISCONNECT,
            WTS_REMOTE_CONNECT,
            WTS_REMOTE_DISCONNECT,
            WTS_SESSION_LOGOFF,
            WTS_SESSION_LOCK,
            WTS_SESSION_UNLOCK,
        ] {
            assert!(should_reset_for_session_change(event));
        }
        assert!(!should_reset_for_session_change(WTS_SESSION_LOGON));
        assert!(!should_reset_for_session_change(WTS_SESSION_REMOTE_CONTROL));
        assert!(!should_reset_for_session_change(0));

        for event in [
            PBT_APMSUSPEND,
            PBT_APMRESUMEAUTOMATIC,
            PBT_APMRESUMESUSPEND,
        ] {
            assert!(should_reset_for_power_broadcast(event));
        }
        assert!(!should_reset_for_power_broadcast(0));
        assert!(!should_reset_for_power_broadcast(10));
    }

    #[test]
    fn input_window_queues_reset_on_lock_unlock_power_and_desktop_switch() {
        let window = create_input_window().expect("create message-only input window");
        let watchers = SessionWatchers::install(window);
        assert_eq!(drain_reset_messages(window), 0);

        unsafe {
            SendMessageW(
                window,
                WM_WTSSESSION_CHANGE,
                Some(WPARAM(WTS_SESSION_LOCK as usize)),
                Some(LPARAM(0)),
            );
        }
        assert_eq!(drain_reset_messages(window), 1);

        unsafe {
            SendMessageW(
                window,
                WM_WTSSESSION_CHANGE,
                Some(WPARAM(WTS_SESSION_UNLOCK as usize)),
                Some(LPARAM(0)),
            );
        }
        assert_eq!(drain_reset_messages(window), 1);

        unsafe {
            SendMessageW(
                window,
                WM_POWERBROADCAST,
                Some(WPARAM(PBT_APMSUSPEND as usize)),
                Some(LPARAM(0)),
            );
        }
        assert_eq!(drain_reset_messages(window), 1);

        unsafe {
            SendMessageW(
                window,
                WM_WTSSESSION_CHANGE,
                Some(WPARAM(WTS_SESSION_LOGON as usize)),
                Some(LPARAM(0)),
            );
        }
        assert_eq!(drain_reset_messages(window), 0);

        unsafe {
            desktop_switch_proc(
                HWINEVENTHOOK::default(),
                EVENT_SYSTEM_DESKTOPSWITCH,
                HWND::default(),
                0,
                0,
                0,
                0,
            );
        }
        assert_eq!(drain_reset_messages(window), 1);

        drop(watchers);
        let _ = unsafe { DestroyWindow(window) };
        let _ = unsafe { UnregisterClassW(INPUT_WINDOW_CLASS, None) };
    }

    #[test]
    fn reset_gate_drops_backlogged_input_and_handles_wraparound_and_ttl() {
        let t0 = Instant::now();
        let mut gate = None;

        // No active gate: input passes through.
        assert!(!ResetGate::should_drop(&mut gate, 1000, t0));

        // Reset at tick 1000 drops older and same-tick queued inputs.
        ResetGate::record(&mut gate, 1000, t0);
        assert!(ResetGate::should_drop(&mut gate, 950, t0));
        assert!(ResetGate::should_drop(&mut gate, 1000, t0));
        // An older reset timestamp must not regress the watermark.
        ResetGate::record(&mut gate, 980, t0);
        assert!(ResetGate::should_drop(&mut gate, 995, t0));
        // First strictly newer input passes and clears the gate.
        assert!(!ResetGate::should_drop(&mut gate, 1001, t0));
        assert!(gate.is_none());

        // 32-bit GetTickCount wraparound: reset just after wrap drops pre-wrap input.
        ResetGate::record(&mut gate, 5, t0);
        assert!(ResetGate::should_drop(&mut gate, u32::MAX - 2, t0));
        assert!(!ResetGate::should_drop(&mut gate, 10, t0));
        assert!(gate.is_none());

        // Reset just before wrap allows post-wrap input.
        ResetGate::record(&mut gate, u32::MAX - 2, t0);
        assert!(ResetGate::should_drop(&mut gate, u32::MAX - 10, t0));
        assert!(!ResetGate::should_drop(&mut gate, 3, t0));
        assert!(gate.is_none());

        // Expired gate clears instead of risking 24.8-day wraparound false drops.
        ResetGate::record(&mut gate, 1000, t0);
        assert!(!ResetGate::should_drop(
            &mut gate,
            500,
            t0 + RESET_GATE_TTL + Duration::from_secs(1)
        ));
        assert!(gate.is_none());
    }
}
