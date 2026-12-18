use std::path::PathBuf;

/// Opens a native OS file dialog restricted to `.ybpack` character pack files.
/// Returns `Ok(None)` cleanly when the user cancels without any side effects.
pub fn pick_ybpack_file() -> Result<Option<PathBuf>, String> {
    #[cfg(windows)]
    {
        pick_windows()
    }
    #[cfg(target_os = "macos")]
    {
        pick_macos()
    }
    #[cfg(target_os = "linux")]
    {
        pick_linux()
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        Err("当前平台暂不支持本地文件选择器".to_string())
    }
}

#[cfg(windows)]
fn pick_windows() -> Result<Option<PathBuf>, String> {
    use windows::{
        core::{PCWSTR, PWSTR},
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            UI::Shell::{
                Common::COMDLG_FILTERSPEC, FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST,
                FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
            },
        },
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let should_uninit = init_hr.is_ok();

        let result = (|| -> Result<Option<PathBuf>, String> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                    .map_err(|e| format!("无法打开文件选择对话框: {e}"))?;

            let title = to_wide("选择角色包 (.ybpack)");
            let _ = dialog.SetTitle(PCWSTR(title.as_ptr()));

            let opts = dialog.GetOptions().unwrap_or_default();
            let _ = dialog.SetOptions(
                opts | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST | FOS_FORCEFILESYSTEM,
            );

            let label = to_wide("YIERBUBU 角色包 (*.ybpack)");
            let pattern = to_wide("*.ybpack");
            let specs = [COMDLG_FILTERSPEC {
                pszName: PCWSTR(label.as_ptr()),
                pszSpec: PCWSTR(pattern.as_ptr()),
            }];
            let _ = dialog.SetFileTypes(&specs);
            let _ = dialog.SetFileTypeIndex(1);

            match dialog.Show(None) {
                Ok(()) => {}
                Err(err) if err.code() == ERROR_CANCELLED.to_hresult() => return Ok(None),
                Err(err) => return Err(format!("打开文件选择对话框失败: {err}")),
            }

            let item = dialog
                .GetResult()
                .map_err(|e| format!("读取所选文件失败: {e}"))?;
            let raw_path: PWSTR = item
                .GetDisplayName(SIGDN_FILESYSPATH)
                .map_err(|e| format!("解析文件路径失败: {e}"))?;
            let path_str = raw_path
                .to_string()
                .map_err(|e| format!("文件路径编码无效: {e}"))?;
            CoTaskMemFree(Some(raw_path.0 as *const _));
            Ok(Some(PathBuf::from(path_str)))
        })();

        if should_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(target_os = "macos")]
fn pick_macos() -> Result<Option<PathBuf>, String> {
    use std::process::Command;

    let script = r#"try
        POSIX path of (choose file of type {"ybpack"} with prompt "选择角色包 (.ybpack)")
    on error number -128
        return ""
    end try"#;
    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|e| format!("无法启动系统文件选择器: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        Ok(None)
    } else {
        Ok(Some(PathBuf::from(text)))
    }
}

#[cfg(target_os = "linux")]
fn pick_linux() -> Result<Option<PathBuf>, String> {
    use std::process::Command;

    if let Ok(output) = Command::new("zenity")
        .args([
            "--file-selection",
            "--title=选择角色包 (.ybpack)",
            "--file-filter=YIERBUBU 角色包 (*.ybpack) | *.ybpack",
        ])
        .output()
    {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
            return Ok(if text.is_empty() {
                None
            } else {
                Some(PathBuf::from(text))
            });
        }
        if output.status.code() == Some(1) {
            return Ok(None);
        }
    }

    if let Ok(output) = Command::new("kdialog")
        .args(["--getopenfilename", ".", "*.ybpack|YIERBUBU 角色包"])
        .output()
    {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
            return Ok(if text.is_empty() {
                None
            } else {
                Some(PathBuf::from(text))
            });
        }
        if output.status.code() == Some(1) {
            return Ok(None);
        }
    }

    Err("未找到系统文件选择器（zenity 或 kdialog）".to_string())
}
