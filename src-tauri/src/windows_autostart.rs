use std::{
    env, io,
    os::windows::ffi::OsStrExt,
    path::Path,
};

use windows::{
    core::{w, Interface, Owned, BSTR, PCWSTR, PWSTR},
    Win32::{
        Foundation::{
            ERROR_CANCELLED, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, E_ACCESSDENIED,
            HLOCAL, HWND, LocalFree, RPC_E_CHANGED_MODE, VARIANT_FALSE, VARIANT_TRUE,
            WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Security::{
            Authorization::ConvertSidToStringSidW, GetTokenInformation, TokenUser, TOKEN_QUERY,
            TOKEN_USER,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            Registry::{
                RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
                RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE,
                KEY_SET_VALUE, REG_BINARY, REG_OPTION_NON_VOLATILE, REG_SZ,
            },
            TaskScheduler::{
                IExecAction, ILogonTrigger, IRegistrationTrigger, ITaskDefinition, ITaskFolder, ITaskService,
                TaskScheduler, TASK_ACTION_EXEC, TASK_CREATE_OR_UPDATE, TASK_CREATION,
                TASK_INSTANCES_IGNORE_NEW, TASK_LOGON_INTERACTIVE_TOKEN, TASK_RUNLEVEL_HIGHEST,
                TASK_TRIGGER_LOGON, TASK_TRIGGER_REGISTRATION, TASK_UPDATE,
            },
            Threading::{
                GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, WaitForSingleObject,
            },
            Variant::VARIANT,
        },
        UI::{
            Shell::{
                ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS,
                SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::SW_HIDE,
        },
    },
};

const CLI_CONFIGURE_ARG: &str = "--game-mode-autostart-task";
const CLI_CLEANUP_ARG: &str = "--cleanup-game-mode-autostart";
const CLI_MIGRATE_ARG: &str = "--migrate-game-mode-autostart";
const CLI_NO_ELEVATION_PROMPT_ARG: &str = "--no-elevation-prompt";
const CLI_USER_SID_ARG: &str = "--user-sid";
pub const TASK_LAUNCH_ARG: &str = "--game-mode-autostart";
const TASK_NAME_PREFIX: &str = "YIERBUBU-GameMode-Autostart-";
const LOGON_DELAY: &str = "PT8S";
const RESTART_INTERVAL: &str = "PT1M";
pub const MAX_STARTUP_RETRIES: u8 = 2;
const REG_RUN_KEY: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
const REG_STARTUP_APPROVED_KEY: PCWSTR =
    w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
const REG_VALUE_NAME: PCWSTR = w!("YIERBUBU");
const STARTUP_APPROVED_ENABLED: [u8; 12] = [0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WindowsAutostartState {
    pub enabled: bool,
    pub game_mode: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TaskAction {
    Enable,
    Disable,
}

#[derive(Debug, PartialEq, Eq)]
enum TaskState {
    Missing,
    Disabled,
    Enabled {
        exe_path: Option<String>,
        startup_policy_current: bool,
    },
}

fn normalize_windows_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    let without_verbatim = trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed);
    without_verbatim.to_lowercase()
}

fn paths_match_windows(stored: &str, current_exe: &Path) -> bool {
    let Some(current) = current_exe.to_str() else {
        return Path::new(stored) == current_exe;
    };
    normalize_windows_path(stored) == normalize_windows_path(current)
}

impl TaskState {
    fn needs_migration(&self, current_exe: &Path) -> bool {
        match self {
            Self::Enabled {
                exe_path,
                startup_policy_current,
            } => {
                !startup_policy_current
                    || !exe_path
                        .as_deref()
                        .is_some_and(|stored| paths_match_windows(stored, current_exe))
            }
            Self::Missing | Self::Disabled => false,
        }
    }
}

struct ComGuard {
    uninitialize: bool,
}

impl ComGuard {
    fn init() -> Result<Self, String> {
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_ok() {
            Ok(Self { uninitialize: true })
        } else if hr == RPC_E_CHANGED_MODE {
            Ok(Self {
                uninitialize: false,
            })
        } else {
            Err(format!("初始化 COM 失败：{hr}"))
        }
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.uninitialize {
            unsafe { CoUninitialize() };
        }
    }
}

struct RegKeyGuard(HKEY);

impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

fn task_name_for_sid(sid: &str) -> String {
    format!("{TASK_NAME_PREFIX}{sid}")
}

fn retry_task_name(sid: &str, attempt: u8) -> String {
    format!("{}-Retry-{attempt}", task_name_for_sid(sid))
}

fn is_valid_sid(sid: &str) -> bool {
    let Some(rest) = sid.strip_prefix("S-1-") else {
        return false;
    };
    if rest.is_empty() || sid.len() > 128 {
        return false;
    }
    rest.split('-')
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn current_user_sid() -> Result<String, String> {
    let mut token = Owned::default();
    unsafe {
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut *token)
            .map_err(|error| format!("无法获取当前用户令牌：{error}"))?;
    }
    let mut needed = 0u32;
    let _ = unsafe { GetTokenInformation(*token, TokenUser, None, 0, &mut needed) };
    if needed == 0 {
        return Err("无法读取当前用户 SID 长度。".into());
    }
    let mut buffer = vec![0u8; needed as usize];
    unsafe {
        GetTokenInformation(
            *token,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            needed,
            &mut needed,
        )
        .map_err(|error| format!("无法读取当前用户信息：{error}"))?;
    }
    let token_user = unsafe { &*(buffer.as_ptr().cast::<TOKEN_USER>()) };
    let mut wide_sid = PWSTR::null();
    unsafe {
        ConvertSidToStringSidW(token_user.User.Sid, &mut wide_sid)
            .map_err(|error| format!("无法格式化当前用户 SID：{error}"))?;
    }
    let sid = unsafe { wide_sid.to_string() }
        .map_err(|error| format!("无法解码当前用户 SID：{error}"));
    unsafe {
        let _ = LocalFree(Some(HLOCAL(wide_sid.0.cast())));
    }
    sid
}

fn connect_task_root() -> Result<(ITaskService, ITaskFolder), String> {
    let service: ITaskService = unsafe { CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER) }
        .map_err(|error| format!("无法连接 Windows 任务计划程序：{error}"))?;
    let empty = VARIANT::default();
    let root_folder = unsafe {
        service
            .Connect(&empty, &empty, &empty, &empty)
            .map_err(|error| format!("无法连接本机任务计划服务：{error}"))?;
        service
            .GetFolder(&BSTR::from("\\"))
            .map_err(|error| format!("无法打开任务计划程序根目录：{error}"))?
    };
    Ok((service, root_folder))
}

fn is_not_found_error(error: &windows::core::Error) -> bool {
    let code = error.code();
    code == ERROR_FILE_NOT_FOUND.to_hresult() || code == ERROR_PATH_NOT_FOUND.to_hresult()
}

fn query_task_state(user_sid: &str) -> Result<TaskState, String> {
    let _com = ComGuard::init()?;
    let (_service, root_folder) = connect_task_root()?;
    let task_name = BSTR::from(task_name_for_sid(user_sid));
    let task = match unsafe { root_folder.GetTask(&task_name) } {
        Ok(task) => task,
        Err(error) if is_not_found_error(&error) => return Ok(TaskState::Missing),
        Err(error) if error.code() == E_ACCESSDENIED => {
            return Ok(TaskState::Enabled {
                exe_path: None,
                startup_policy_current: false,
            });
        }
        Err(error) => return Err(format!("无法读取游戏模式自启动任务：{error}")),
    };
    let enabled = unsafe { task.Enabled() }
        .map_err(|error| format!("无法读取游戏模式自启动任务的启用状态：{error}"))?
        != VARIANT_FALSE;
    if !enabled {
        return Ok(TaskState::Disabled);
    }
    let definition = unsafe { task.Definition() }.ok();
    let exe_path = definition.as_ref().and_then(|definition| unsafe {
        let exec = first_exec_action(definition).ok()?;
        let mut path = BSTR::new();
        exec.Path(&mut path).ok()?;
        Some(path.to_string())
    });
    Ok(TaskState::Enabled {
        exe_path,
        startup_policy_current: definition
            .as_ref()
            .is_some_and(|definition| task_has_startup_policy(definition).unwrap_or(false)),
    })
}

fn first_exec_action(definition: &ITaskDefinition) -> windows::core::Result<IExecAction> {
    unsafe { definition.Actions()?.get_Item(1)?.cast::<IExecAction>() }
}

fn task_has_startup_policy(definition: &ITaskDefinition) -> windows::core::Result<bool> {
    let mut delay = BSTR::new();
    let mut interval = BSTR::new();
    let mut count = 0;
    let mut arguments = BSTR::new();
    unsafe {
        definition
            .Triggers()?
            .get_Item(1)?
            .cast::<ILogonTrigger>()?
            .Delay(&mut delay)?;
        let settings = definition.Settings()?;
        settings.RestartInterval(&mut interval)?;
        settings.RestartCount(&mut count)?;
        first_exec_action(definition)?.Arguments(&mut arguments)?;
    }
    Ok(delay == LOGON_DELAY
        && interval == RESTART_INTERVAL
        && count == i32::from(MAX_STARTUP_RETRIES)
        && arguments == TASK_LAUNCH_ARG)
}

fn build_task_definition(
    service: &ITaskService,
    user_sid: &str,
    exe_path: &Path,
    retry: Option<u8>,
) -> Result<ITaskDefinition, String> {
    let exe_str = exe_path
        .to_str()
        .ok_or_else(|| "当前程序路径包含无法处理的字符。".to_string())?;
    let definition = unsafe {
        service
            .NewTask(0)
            .map_err(|error| format!("无法创建任务定义：{error}"))?
    };

    unsafe {
        let reg_info = definition
            .RegistrationInfo()
            .map_err(|error| format!("无法读取任务注册信息：{error}"))?;
        reg_info
            .SetAuthor(&BSTR::from("YIERBUBU"))
            .map_err(|error| format!("无法设置任务作者：{error}"))?;
        reg_info
            .SetDescription(&BSTR::from("以游戏模式（管理员身份）开机自启动 YIERBUBU"))
            .map_err(|error| format!("无法设置任务描述：{error}"))?;

        let principal = definition
            .Principal()
            .map_err(|error| format!("无法读取任务主体设置：{error}"))?;
        principal
            .SetId(&BSTR::from("Author"))
            .map_err(|error| format!("无法设置任务主体 ID：{error}"))?;
        principal
            .SetUserId(&BSTR::from(user_sid))
            .map_err(|error| format!("无法设置任务用户：{error}"))?;
        principal
            .SetLogonType(TASK_LOGON_INTERACTIVE_TOKEN)
            .map_err(|error| format!("无法设置任务登录类型：{error}"))?;
        principal
            .SetRunLevel(TASK_RUNLEVEL_HIGHEST)
            .map_err(|error| format!("无法设置最高权限运行：{error}"))?;

        let settings = definition
            .Settings()
            .map_err(|error| format!("无法读取任务运行设置：{error}"))?;
        settings
            .SetEnabled(VARIANT_TRUE)
            .map_err(|error| format!("无法启用任务：{error}"))?;
        settings
            .SetDisallowStartIfOnBatteries(VARIANT_FALSE)
            .map_err(|error| format!("无法设置电池供电策略：{error}"))?;
        settings
            .SetStopIfGoingOnBatteries(VARIANT_FALSE)
            .map_err(|error| format!("无法设置切换电池策略：{error}"))?;
        settings
            .SetAllowDemandStart(if retry.is_some() { VARIANT_FALSE } else { VARIANT_TRUE })
            .map_err(|error| format!("无法设置手动运行权限：{error}"))?;
        settings
            .SetStartWhenAvailable(VARIANT_FALSE)
            .map_err(|error| format!("无法设置错过触发策略：{error}"))?;
        settings
            .SetExecutionTimeLimit(&BSTR::from("PT0S"))
            .map_err(|error| format!("无法取消任务超时限制：{error}"))?;
        settings
            .SetMultipleInstances(TASK_INSTANCES_IGNORE_NEW)
            .map_err(|error| format!("无法设置单实例策略：{error}"))?;
        let triggers = definition.Triggers().map_err(|error| format!("无法读取任务触发器集合：{error}"))?;
        if retry.is_some() {
            let trigger: IRegistrationTrigger = triggers.Create(TASK_TRIGGER_REGISTRATION)
                .and_then(|trigger| trigger.cast())
                .map_err(|error| format!("无法创建启动重试触发器：{error}"))?;
            trigger.SetDelay(&BSTR::from(RESTART_INTERVAL))
                .map_err(|error| format!("无法设置启动重试延迟：{error}"))?;
        } else {
            settings.SetRestartCount(i32::from(MAX_STARTUP_RETRIES))
                .and_then(|_| settings.SetRestartInterval(&BSTR::from(RESTART_INTERVAL)))
                .map_err(|error| format!("无法设置任务失败重启策略：{error}"))?;
            let trigger: ILogonTrigger = triggers.Create(TASK_TRIGGER_LOGON)
                .and_then(|trigger| trigger.cast())
                .map_err(|error| format!("无法创建登录触发器：{error}"))?;
            trigger.SetUserId(&BSTR::from(user_sid))
                .and_then(|_| trigger.SetDelay(&BSTR::from(LOGON_DELAY)))
                .map_err(|error| format!("无法设置登录触发条件：{error}"))?;
        }

        let actions = definition
            .Actions()
            .map_err(|error| format!("无法读取任务操作集合：{error}"))?;
        let action: IExecAction = actions
            .Create(TASK_ACTION_EXEC)
            .map_err(|error| format!("无法创建启动操作：{error}"))?
            .cast()
            .map_err(|error| format!("无法转换启动操作：{error}"))?;
        action
            .SetPath(&BSTR::from(exe_str))
            .map_err(|error| format!("无法设置启动程序路径：{error}"))?;
        let args = match retry {
            Some(attempt) => format!("{TASK_LAUNCH_ARG} {attempt}"),
            None => TASK_LAUNCH_ARG.to_string(),
        };
        action
            .SetArguments(&BSTR::from(args))
            .map_err(|error| format!("无法设置任务启动参数：{error}"))?;
        if let Some(dir) = exe_path.parent().and_then(Path::to_str) {
            action
                .SetWorkingDirectory(&BSTR::from(dir))
                .map_err(|error| format!("无法设置工作目录：{error}"))?;
        }
    }
    Ok(definition)
}

fn register_task(user_sid: &str, exe_path: &Path, flags: TASK_CREATION) -> Result<(), String> {
    register_task_with_retry(user_sid, exe_path, flags, None)?;
    // Remove any legacy HKLM Run entry that older elevated runs might have created.
    let _ = delete_run_value(HKEY_LOCAL_MACHINE);
    Ok(())
}

fn register_task_with_retry(
    user_sid: &str,
    exe_path: &Path,
    flags: TASK_CREATION,
    retry: Option<u8>,
) -> Result<(), String> {
    let _com = ComGuard::init()?;
    let (service, root_folder) = connect_task_root()?;
    let definition = build_task_definition(&service, user_sid, exe_path, retry)?;
    let task_name = BSTR::from(match retry {
        Some(attempt) => retry_task_name(user_sid, attempt),
        None => task_name_for_sid(user_sid),
    });
    let user_variant = VARIANT::from(BSTR::from(user_sid));
    let empty = VARIANT::default();
    // Grant the target non-elevated user read access so Settings can query status without UAC.
    let sddl = VARIANT::from(BSTR::from(format!(
        "D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;FR;;;{user_sid})"
    )));
    unsafe {
        root_folder
            .RegisterTaskDefinition(
                &task_name,
                &definition,
                flags.0,
                &user_variant,
                &empty,
                TASK_LOGON_INTERACTIVE_TOKEN,
                &sddl,
            )
            .map_err(|error| format!("无法注册游戏模式自启动任务：{error}"))?;
    }

    Ok(())
}

fn delete_task(user_sid: &str) -> Result<(), String> {
    let _com = ComGuard::init()?;
    let (_service, root_folder) = connect_task_root()?;
    delete_named_task(&root_folder, &task_name_for_sid(user_sid))?;
    for attempt in 1..=MAX_STARTUP_RETRIES {
        delete_named_task(&root_folder, &retry_task_name(user_sid, attempt))?;
    }
    let _ = delete_run_value(HKEY_LOCAL_MACHINE);
    Ok(())
}

fn delete_named_task(root_folder: &ITaskFolder, name: &str) -> Result<(), String> {
    match unsafe { root_folder.DeleteTask(&BSTR::from(name), 0) } {
        Ok(()) => Ok(()),
        Err(error) if is_not_found_error(&error) => Ok(()),
        Err(error) => Err(format!("无法删除游戏模式自启动任务：{error}")),
    }
}

pub fn begin_scheduled_attempt(attempt: u8) -> Result<bool, String> {
    let user_sid = current_user_sid()?;
    let _com = ComGuard::init()?;
    let (_, root) = connect_task_root()?;
    if attempt == 0 {
        for retry in 1..=MAX_STARTUP_RETRIES {
            delete_named_task(&root, &retry_task_name(&user_sid, retry))?;
        }
        return Ok(true);
    }
    // Removing the one-shot registration leaves its running process in place.
    delete_named_task(&root, &retry_task_name(&user_sid, attempt))?;
    Ok(matches!(query_task_state(&user_sid)?, TaskState::Enabled { .. }))
}

pub fn schedule_startup_retry(attempt: u8) -> Result<(), String> {
    let user_sid = current_user_sid()?;
    if !matches!(query_task_state(&user_sid)?, TaskState::Enabled { .. }) {
        return Ok(());
    }
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    register_task_with_retry(&user_sid, &exe, TASK_CREATE_OR_UPDATE, Some(attempt))?;
    crate::game_mode::log_startup("game-mode autostart retry", format_args!("attempt={attempt} delay={RESTART_INTERVAL}"));
    Ok(())
}

fn apply_elevated_task_action(action: TaskAction, user_sid: &str) -> Result<(), String> {
    match action {
        TaskAction::Enable => {
            let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
            register_task(user_sid, &exe, TASK_CREATE_OR_UPDATE)
        }
        TaskAction::Disable => delete_task(user_sid),
    }
}

fn migrate_elevated_task(user_sid: &str) -> Result<(), String> {
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    if query_task_state(user_sid)?.needs_migration(&exe) {
        // If the task was removed since it was queried, an update must not recreate it.
        register_task(user_sid, &exe, TASK_UPDATE)?;
        crate::game_mode::log_startup("game-mode autostart migration", "updated");
    }
    Ok(())
}

fn run_elevated_task_action(owner: HWND, action: TaskAction, user_sid: &str) -> Result<(), String> {
    if crate::game_mode::is_elevated() {
        return apply_elevated_task_action(action, user_sid);
    }
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    let action_arg = match action {
        TaskAction::Enable => "enable",
        TaskAction::Disable => "disable",
    };
    let file: Vec<_> = exe.as_os_str().encode_wide().chain([0]).collect();
    let args: Vec<_> =
        format!("{CLI_CONFIGURE_ARG} {action_arg} {CLI_USER_SID_ARG} {user_sid}")
            .encode_utf16()
            .chain([0])
            .collect();
    let mut launch = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOASYNC | SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI,
        hwnd: owner,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(args.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    let _com = ComGuard::init().map_err(|error| format!("无法请求 Windows 管理员权限：{error}"))?;
    unsafe { ShellExecuteExW(&mut launch) }.map_err(|error| {
        if error.code() == ERROR_CANCELLED.to_hresult() {
            "已取消管理员授权。".to_string()
        } else {
            format!("无法请求 Windows 管理员权限：{error}")
        }
    })?;

    if launch.hProcess.is_invalid() {
        return Err("无法等待管理员权限操作完成。".into());
    }
    let process = unsafe { Owned::new(launch.hProcess) };
    match unsafe { WaitForSingleObject(*process, 30_000) } {
        WAIT_OBJECT_0 => {}
        WAIT_TIMEOUT => return Err("更新游戏模式自启动超时，请重试。".into()),
        _ => return Err(format!("等待管理员权限操作失败：{}", io::Error::last_os_error())),
    }
    let mut exit_code = 1u32;
    unsafe {
        GetExitCodeProcess(*process, &mut exit_code)
            .map_err(|error| format!("无法读取管理员操作结果：{error}"))?;
    }
    if exit_code != 0 {
        return Err(match action {
            TaskAction::Enable => "注册游戏模式自启动任务失败，请重试。".into(),
            TaskAction::Disable => "移除游戏模式自启动任务失败，请重试。".into(),
        });
    }
    Ok(())
}

pub fn handle_cli_if_present() {
    let mut args = env::args_os().skip(1);
    let Some(first) = args.next() else {
        return;
    };
    if first == CLI_CONFIGURE_ARG {
        let action = match args.next().and_then(|arg| arg.into_string().ok()).as_deref() {
            Some("enable") => TaskAction::Enable,
            Some("disable") => TaskAction::Disable,
            _ => std::process::exit(2),
        };
        let requested_sid = match args.next() {
            Some(flag) if flag == CLI_USER_SID_ARG => {
                let sid = args.next().and_then(|arg| arg.into_string().ok());
                match sid {
                    Some(sid) if is_valid_sid(&sid) => Some(sid),
                    _ => std::process::exit(2),
                }
            }
            None => None,
            Some(_) => std::process::exit(2),
        };
        if !crate::game_mode::is_elevated() {
            eprintln!("game-mode autostart configuration requires elevation");
            std::process::exit(1);
        }
        let user_sid = match requested_sid {
            Some(sid) => sid,
            None => match current_user_sid() {
                Ok(sid) => sid,
                Err(error) => {
                    eprintln!("{error}");
                    std::process::exit(1);
                }
            },
        };
        match apply_elevated_task_action(action, &user_sid) {
            Ok(()) => std::process::exit(0),
            Err(error) => {
                crate::game_mode::log_startup("game-mode autostart configuration", error);
                std::process::exit(1);
            }
        }
    }

    if first == CLI_MIGRATE_ARG {
        match migrate_after_install() {
            Ok(()) => std::process::exit(0),
            Err(error) => {
                crate::game_mode::log_startup("game-mode autostart installer migration", error);
                std::process::exit(1);
            }
        }
    }

    if first == CLI_CLEANUP_ARG {
        let allow_elevation_prompt =
            !args.next().is_some_and(|arg| arg == CLI_NO_ELEVATION_PROMPT_ARG);
        if let Ok(user_sid) = current_user_sid() {
            let needs_cleanup = matches!(
                query_task_state(&user_sid),
                Ok(TaskState::Enabled { .. } | TaskState::Disabled)
            ) || has_run_value(HKEY_LOCAL_MACHINE);
            if needs_cleanup && (allow_elevation_prompt || crate::game_mode::is_elevated()) {
                let _ = run_elevated_task_action(HWND::default(), TaskAction::Disable, &user_sid);
            }
        }
        std::process::exit(0);
    }
}

fn has_run_value(root: HKEY) -> bool {
    let mut hkey = HKEY::default();
    let status = unsafe { RegOpenKeyExW(root, REG_RUN_KEY, Some(0), KEY_QUERY_VALUE, &mut hkey) };
    if status.is_err() {
        return false;
    }
    let _guard = RegKeyGuard(hkey);
    unsafe { RegQueryValueExW(hkey, REG_VALUE_NAME, None, None, None, None).is_ok() }
}

fn is_startup_approved(root: HKEY) -> bool {
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            root,
            REG_STARTUP_APPROVED_KEY,
            Some(0),
            KEY_QUERY_VALUE,
            &mut hkey,
        )
    };
    if status.is_err() {
        return true;
    }
    let _guard = RegKeyGuard(hkey);
    let mut size = 0u32;
    if unsafe { RegQueryValueExW(hkey, REG_VALUE_NAME, None, None, None, Some(&mut size)).is_err() }
    {
        return true;
    }
    let mut bytes = vec![0u8; size as usize];
    if unsafe {
        RegQueryValueExW(
            hkey,
            REG_VALUE_NAME,
            None,
            None,
            Some(bytes.as_mut_ptr()),
            Some(&mut size),
        )
        .is_err()
    } {
        return true;
    }
    is_startup_approved_bytes(&bytes[..size as usize])
}

fn is_startup_approved_bytes(bytes: &[u8]) -> bool {
    bytes.len() < 8 || bytes.iter().rev().take(8).all(|byte| *byte == 0)
}

fn is_registry_autostart_enabled() -> bool {
    let hkcu = has_run_value(HKEY_CURRENT_USER) && is_startup_approved(HKEY_CURRENT_USER);
    let hklm = has_run_value(HKEY_LOCAL_MACHINE) && is_startup_approved(HKEY_LOCAL_MACHINE);
    hkcu || hklm
}

fn enable_hkcu_autostart() -> Result<(), String> {
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    let command = format!("\"{}\"", exe.display());
    let wide: Vec<u16> = command.encode_utf16().chain([0]).collect();
    let bytes = unsafe {
        std::slice::from_raw_parts(wide.as_ptr().cast::<u8>(), wide.len() * size_of::<u16>())
    };

    let mut hkey = HKEY::default();
    unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            REG_RUN_KEY,
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            None,
            &mut hkey,
            None,
        )
        .ok()
        .map_err(|error| format!("无法写入开机自启动注册表：{error}"))?;
    }
    let _guard = RegKeyGuard(hkey);
    unsafe {
        RegSetValueExW(hkey, REG_VALUE_NAME, Some(0), REG_SZ, Some(bytes))
            .ok()
            .map_err(|error| format!("无法保存开机自启动项：{error}"))?;
    }

    // Re-enable in StartupApproved if the user previously disabled it via Task Manager.
    let mut approved_key = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            REG_STARTUP_APPROVED_KEY,
            Some(0),
            KEY_SET_VALUE,
            &mut approved_key,
        )
        .is_ok()
    } {
        let _approved_guard = RegKeyGuard(approved_key);
        let _ = unsafe {
            RegSetValueExW(
                approved_key,
                REG_VALUE_NAME,
                Some(0),
                REG_BINARY,
                Some(&STARTUP_APPROVED_ENABLED),
            )
        };
    }

    Ok(())
}

fn delete_run_value(root: HKEY) -> Result<(), String> {
    let mut hkey = HKEY::default();
    let open = unsafe { RegOpenKeyExW(root, REG_RUN_KEY, Some(0), KEY_SET_VALUE, &mut hkey) };
    if open == ERROR_FILE_NOT_FOUND || open == ERROR_PATH_NOT_FOUND {
        return Ok(());
    }
    open.ok()
        .map_err(|error| format!("无法打开开机自启动注册表：{error}"))?;
    let _guard = RegKeyGuard(hkey);
    let delete = unsafe { RegDeleteValueW(hkey, REG_VALUE_NAME) };
    if delete == ERROR_FILE_NOT_FOUND || delete == ERROR_PATH_NOT_FOUND {
        return Ok(());
    }
    delete
        .ok()
        .map_err(|error| format!("无法移除开机自启动项：{error}"))
}

pub fn current_state() -> WindowsAutostartState {
    let game_mode = current_user_sid()
        .ok()
        .and_then(|sid| query_task_state(&sid).ok())
        .is_some_and(|state| matches!(state, TaskState::Enabled { .. }));
    let registry = is_registry_autostart_enabled();
    WindowsAutostartState {
        enabled: game_mode || registry,
        game_mode,
    }
}

fn migrate_after_install() -> Result<(), String> {
    let user_sid = current_user_sid()?;
    if crate::game_mode::is_elevated() {
        return migrate_elevated_task(&user_sid);
    }
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    if query_task_state(&user_sid)?.needs_migration(&exe) {
        // Never prompt for UAC inside the installer's blocking ExecWait: a windowless
        // child calling ShellExecuteExW("runas") with HWND=NULL can leave the UAC prompt
        // hidden behind the frozen NSIS window (or hang passive/silent updates).
        // The next elevated launch runs sync_elevated_task_path_if_needed() silently.
        return Err("deferred: installer is not elevated".into());
    }
    Ok(())
}

pub fn sync_elevated_task_path_if_needed() -> Result<(), String> {
    migrate_elevated_task(&current_user_sid()?)
}

pub fn apply(owner: HWND, enabled: bool, game_mode: bool) -> Result<WindowsAutostartState, String> {
    let user_sid = current_user_sid()?;
    let task_state = query_task_state(&user_sid)?;
    let has_legacy_hklm = has_run_value(HKEY_LOCAL_MACHINE);
    let needs_task_removal = match task_state {
        TaskState::Enabled { .. } => true,
        TaskState::Disabled => crate::game_mode::is_elevated(),
        TaskState::Missing => false,
    } || has_legacy_hklm;

    if enabled && game_mode {
        run_elevated_task_action(owner, TaskAction::Enable, &user_sid)?;
        delete_run_value(HKEY_CURRENT_USER)?;
    } else {
        if needs_task_removal {
            run_elevated_task_action(owner, TaskAction::Disable, &user_sid)?;
        }
        if enabled {
            enable_hkcu_autostart()?;
        } else {
            delete_run_value(HKEY_CURRENT_USER)?;
        }
    }

    Ok(current_state())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_windows_sid_format() {
        assert!(is_valid_sid("S-1-5-21-3623811015-3361044348-30300820-1013"));
        assert!(is_valid_sid("S-1-5-18"));
        assert!(!is_valid_sid(""));
        assert!(!is_valid_sid("S-1-"));
        assert!(!is_valid_sid("S-1-5--18"));
        assert!(!is_valid_sid("S-1-5-18\" && calc"));
        assert!(!is_valid_sid("S-2-5-18"));
    }

    #[test]
    fn formats_per_user_task_name() {
        assert_eq!(
            task_name_for_sid("S-1-5-21-1-2-3-1001"),
            "YIERBUBU-GameMode-Autostart-S-1-5-21-1-2-3-1001"
        );
    }

    #[test]
    fn checks_startup_approved_bytes() {
        assert!(is_startup_approved_bytes(&[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(!is_startup_approved_bytes(&[3, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]));
        assert!(is_startup_approved_bytes(&[0, 0, 0]));
    }

    #[test]
    fn queries_current_user_sid() {
        let sid = current_user_sid().expect("current user SID should be readable");
        assert!(is_valid_sid(&sid), "unexpected SID format: {sid}");
    }

    #[test]
    fn migrates_enabled_legacy_task_at_the_same_path() {
        let exe = Path::new(r"D:\Apps\YIERBUBU\yierbubu.exe");
        let task = |exe_path: &str, startup_policy_current| TaskState::Enabled {
            exe_path: Some(exe_path.to_string()),
            startup_policy_current,
        };
        assert!(task(r"D:\Apps\YIERBUBU\yierbubu.exe", false).needs_migration(exe));
        assert!(task(r"C:\Old\yierbubu.exe", true).needs_migration(exe));
        assert!(!task(r"D:\Apps\YIERBUBU\yierbubu.exe", true).needs_migration(exe));
        assert!(!task(r"d:\apps\yierbubu\Yierbubu.exe", true).needs_migration(exe));
        assert!(!task(r#""D:\Apps\YIERBUBU\yierbubu.exe""#, true).needs_migration(exe));
        assert!(!task(r"\\?\D:\Apps\YIERBUBU\yierbubu.exe", true).needs_migration(exe));
        assert!(!TaskState::Missing.needs_migration(exe));
        assert!(!TaskState::Disabled.needs_migration(exe));
    }

    #[test]
    #[ignore = "requires access to the Windows Task Scheduler service from the test process"]
    fn queries_current_user_task_scheduler() {
        let sid = current_user_sid().expect("current user SID should be readable");
        query_task_state(&sid).expect("Task Scheduler query should succeed");
    }

    #[test]
    #[ignore = "requires access to the Windows Task Scheduler service from the test process"]
    fn creates_and_recognizes_the_native_startup_policy() {
        let _com = ComGuard::init().unwrap();
        let (service, _) = connect_task_root().unwrap();
        let user_sid = current_user_sid().unwrap();
        let exe_path = env::current_exe().unwrap();
        let definition = build_task_definition(&service, &user_sid, &exe_path, None).unwrap();
        assert!(task_has_startup_policy(&definition).unwrap());

        let mut xml = BSTR::new();
        unsafe { definition.XmlText(&mut xml).unwrap() };
        let xml = xml.to_string();
        for expected in [
            "<Delay>PT8S</Delay>",
            "<Interval>PT1M</Interval>",
            "<Count>2</Count>",
            "<LogonType>InteractiveToken</LogonType>",
            "<RunLevel>HighestAvailable</RunLevel>",
            "<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
        ] {
            assert!(xml.contains(expected), "missing {expected} in task XML");
        }

        unsafe {
            definition.Settings().unwrap().SetRestartCount(0).unwrap();
        }
        assert!(!task_has_startup_policy(&definition).unwrap());

        let without_args = build_task_definition(&service, &user_sid, &exe_path, None).unwrap();
        unsafe {
            first_exec_action(&without_args)
                .unwrap()
                .SetArguments(&BSTR::new())
                .unwrap();
        }
        assert!(!task_has_startup_policy(&without_args).unwrap());

        let retry = build_task_definition(&service, &user_sid, &exe_path, Some(2)).unwrap();
        let mut xml = BSTR::new();
        unsafe { retry.XmlText(&mut xml).unwrap() };
        let xml = xml.to_string();
        assert!(xml.contains("<RegistrationTrigger>"));
        assert!(xml.contains("<Delay>PT1M</Delay>"));
        assert!(xml.contains("<Arguments>--game-mode-autostart 2</Arguments>"));
        assert!(!xml.contains("<RestartOnFailure>"));
    }
}
