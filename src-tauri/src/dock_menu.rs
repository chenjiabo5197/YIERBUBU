use std::sync::{mpsc, OnceLock};
use tauri::{AppHandle, Emitter, EventTarget};

use crate::desktop::{run_menu_action, MenuAction};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" {
    fn set_pet_overlay(window: *mut std::ffi::c_void, enabled: bool, is_settings: bool);
    fn install_pet_dock_menu() -> bool;
    fn observe_pet_exposure(window: *mut std::ffi::c_void);
    fn pet_low_power_mode() -> bool;
}

pub fn low_power_mode() -> bool {
    // The AppKit bridge checks availability on pre-Monterey systems.
    unsafe { pet_low_power_mode() }
}

#[no_mangle]
extern "C" fn pet_screens_changed() {
    if let Some(app) = APP.get() {
        if let Err(error) = crate::desktop::screens_changed(app) {
            eprintln!("无法检查桌宠所在屏幕: {error}");
        }
    }
}

#[no_mangle]
extern "C" fn pet_power_changed(enabled: bool) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to(EventTarget::window("main"), "pet-low-power", enabled);
    }
}

pub fn set_overlay(window: &tauri::WebviewWindow, enabled: bool) -> tauri::Result<()> {
    let (tx, rx) = mpsc::channel();
    let target = window.clone();
    window.run_on_main_thread(move || {
        let result = target.ns_window().map(|native| {
            // SAFETY: `run_on_main_thread` executes on the AppKit main thread while `target` retains the live window.
            unsafe { set_pet_overlay(native, enabled, target.label() == "settings") };
        });
        let _ = tx.send(result);
    })?;
    rx.recv()
        .map_err(|_| tauri::Error::FailedToReceiveMessage)?
}

#[no_mangle]
extern "C" fn pet_exposure_changed(exposed: bool) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to(EventTarget::window("main"), "pet-exposed", exposed);
    }
}

pub fn install(app: &AppHandle, window: &tauri::WebviewWindow) {
    let _ = APP.set(app.clone());
    // Setup runs on the AppKit main thread, after Tao installs its delegate.
    if let Ok(native) = window.ns_window() {
        // SAFETY: setup retains the pet window on the AppKit main thread.
        unsafe { observe_pet_exposure(native) };
    }
    if !unsafe { install_pet_dock_menu() } {
        eprintln!("无法注册桌宠 Dock 菜单");
    }
}

#[no_mangle]
extern "C" fn pet_session_active(active: bool) {
    if let Some(app) = APP.get() {
        crate::pet_input::macos::set_session_active(app, active);
    }
}

#[no_mangle]
extern "C" fn pet_resume_input(after_wake: bool) -> bool {
    APP.get()
        .is_some_and(|app| crate::pet_input::macos::resume(app, after_wake))
}

fn apply(action: MenuAction) {
    if let Some(app) = APP.get() {
        if let Err(error) = run_menu_action(app, action) {
            eprintln!("Dock 菜单操作失败: {error}");
        }
    }
}

#[no_mangle]
extern "C" fn pet_dock_settings() {
    apply(MenuAction::Settings);
}

#[no_mangle]
extern "C" fn pet_dock_show() {
    apply(MenuAction::Show);
}

#[no_mangle]
extern "C" fn pet_dock_disable_pass_through() {
    apply(MenuAction::DisablePassThrough);
}

#[no_mangle]
extern "C" fn pet_dock_reset() {
    apply(MenuAction::Reset);
}
