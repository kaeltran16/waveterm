// Tells the main window's page when the Windows session is locked and unlocked, so it can stop its endless drawing
// loops behind the lock screen (frontend/app/cockpit/windowsight.ts). The page cannot learn this by itself.
use crate::applog::log_line;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    WM_NCDESTROY, WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
};

// frontend/app/cockpit/windowsight.ts listens for it; the payload is whether the session is now locked
const SESSION_LOCK_EVENT: &str = "session-lock";
const SUBCLASS_ID: usize = 1;

// Must run on the main thread: only the thread that owns a window can subclass it. A failure costs only the drawing
// behind the lock screen, so it is logged, never raised.
pub fn watch(win: &WebviewWindow) {
    if let Err(e) = register(win) {
        log_line(&format!("[tauri] session lock notifications unavailable: {}", e));
    }
}

fn register(win: &WebviewWindow) -> Result<(), String> {
    let hwnd = win.hwnd().map_err(|e| e.to_string())?;
    // freed in on_message when the window is destroyed
    let app = Box::into_raw(Box::new(win.app_handle().clone()));
    unsafe {
        if !SetWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID, app as usize).as_bool() {
            drop(Box::from_raw(app));
            return Err("SetWindowSubclass failed".to_string());
        }
        WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION).map_err(|e| e.to_string())
    }
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    app: usize,
) -> LRESULT {
    let app = app as *mut AppHandle;
    match msg {
        WM_WTSSESSION_CHANGE => match wparam.0 as u32 {
            WTS_SESSION_LOCK => send(&*app, true),
            WTS_SESSION_UNLOCK => send(&*app, false),
            _ => {}
        },
        WM_NCDESTROY => {
            let _ = WTSUnRegisterSessionNotification(hwnd);
            let _ = RemoveWindowSubclass(hwnd, Some(on_message), SUBCLASS_ID);
            drop(Box::from_raw(app));
        }
        _ => {}
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

fn send(app: &AppHandle, locked: bool) {
    if let Err(e) = app.emit_to(crate::MAIN_WINDOW_LABEL, SESSION_LOCK_EVENT, locked) {
        log_line(&format!("[tauri] telling the page the session lock changed failed: {}", e));
    }
}
