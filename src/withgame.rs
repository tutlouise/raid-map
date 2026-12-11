//! Apps that open with the game: when Escape from Tarkov starts, each listed app that isn't
//! already running is started (a Steam app through Steam, so it runs as it normally would).

use std::path::{Path, PathBuf};

/// The file names of the processes running now, lower case.
#[cfg(windows)]
pub fn running() -> Vec<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    let mut out = Vec::new();
    // SAFETY: a process snapshot read with a correctly sized entry, then closed.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return out;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        while ok {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
            out.push(String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase());
            ok = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
    }
    out
}

pub fn game_running(procs: &[String]) -> bool {
    procs.iter().any(|p| p == "escapefromtarkov.exe")
}

fn file_name(path: &str) -> String {
    Path::new(path).file_name().map(|f| f.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// The Steam app id of an exe under `steamapps\common\<dir>`, from that library's manifests.
pub fn steam_app_id(exe: &Path) -> Option<String> {
    let comps: Vec<_> = exe.components().collect();
    let i = comps.iter().position(|c| c.as_os_str().eq_ignore_ascii_case("steamapps"))?;
    if !comps.get(i + 1)?.as_os_str().eq_ignore_ascii_case("common") {
        return None;
    }
    let dir = comps.get(i + 2)?.as_os_str().to_string_lossy().to_string();
    let steamapps: PathBuf = comps[..=i].iter().collect();
    for entry in std::fs::read_dir(&steamapps).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(id) = name.strip_prefix("appmanifest_").and_then(|n| n.strip_suffix(".acf")) else { continue };
        let text = std::fs::read_to_string(entry.path()).unwrap_or_default();
        if acf_value(&text, "installdir").is_some_and(|d| d.eq_ignore_ascii_case(&dir)) {
            return Some(id.to_string());
        }
    }
    None
}

fn acf_value(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|l| {
        let parts: Vec<&str> = l.split('"').collect();
        (parts.len() >= 4 && parts[1].eq_ignore_ascii_case(key)).then(|| parts[3].to_string())
    })
}

/// Starts each app that isn't running. Returns the names started.
#[cfg(windows)]
pub fn start_missing(apps: &[String], procs: &[String]) -> Vec<String> {
    use std::os::windows::process::CommandExt;
    let mut started = Vec::new();
    for app in apps {
        let name = file_name(app);
        if name.is_empty() || procs.contains(&name) || !Path::new(app).is_file() {
            continue;
        }
        let exe = Path::new(app);
        let ok = match steam_app_id(exe) {
            Some(id) => std::process::Command::new("cmd")
                .args(["/c", "start", "", &format!("steam://rungameid/{id}")])
                .creation_flags(0x0800_0000)
                .spawn()
                .is_ok(),
            None => std::process::Command::new(exe).current_dir(exe.parent().unwrap_or(Path::new("."))).spawn().is_ok(),
        };
        if ok {
            started.push(exe.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or(name));
        }
    }
    started
}

/// Apps with a window open now, to pick from: [path, name], no system apps, no duplicates.
#[cfg(windows)]
pub fn windowed_apps() -> Vec<(String, String)> {
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible, GW_OWNER};
    unsafe extern "system" fn each(h: HWND, l: LPARAM) -> i32 {
        // SAFETY: l is the Vec passed below; h a window from EnumWindows.
        unsafe {
            let v = &mut *(l as *mut Vec<u32>);
            if IsWindowVisible(h) != 0 && GetWindowTextLengthW(h) > 0 && GetWindow(h, GW_OWNER).is_null() {
                let mut pid = 0u32;
                GetWindowThreadProcessId(h, &mut pid);
                if pid != 0 && !v.contains(&pid) {
                    v.push(pid);
                }
            }
        }
        1
    }
    let mut pids: Vec<u32> = Vec::new();
    // SAFETY: the callback only touches `pids` for the duration of the call.
    unsafe { EnumWindows(Some(each), &mut pids as *mut _ as LPARAM) };
    let me = std::env::current_exe().map(|p| p.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut out: Vec<(String, String)> = Vec::new();
    for pid in pids {
        // SAFETY: a query handle, closed after reading the image name.
        let path = unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                continue;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0;
            CloseHandle(h);
            if !ok {
                continue;
            }
            String::from_utf16_lossy(&buf[..len as usize])
        };
        let low = path.to_lowercase();
        if low == me || low.starts_with("c:\\windows\\") || low.contains("\\windowsapps\\") || low.ends_with("escapefromtarkov.exe") || low.ends_with("\\raid-map.exe") {
            continue;
        }
        if out.iter().any(|(p, _)| p.eq_ignore_ascii_case(&path)) {
            continue;
        }
        let name = Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        out.push((path, name));
    }
    out.sort_by_key(|a| a.1.to_lowercase());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_steam_app_id_from_the_library_manifest() {
        let lib = std::env::temp_dir().join(format!("rm-steam-{}", std::process::id()));
        let common = lib.join("steamapps").join("common").join("Lossless Scaling");
        std::fs::create_dir_all(&common).unwrap();
        std::fs::write(lib.join("steamapps").join("appmanifest_993090.acf"), "\"AppState\"\n{\n\t\"appid\"\t\t\"993090\"\n\t\"installdir\"\t\t\"Lossless Scaling\"\n}\n").unwrap();
        std::fs::write(lib.join("steamapps").join("appmanifest_1.acf"), "\"AppState\"\n{\n\t\"installdir\"\t\t\"Other\"\n}\n").unwrap();
        assert_eq!(steam_app_id(&common.join("LosslessScaling.exe")).as_deref(), Some("993090"));
        assert_eq!(steam_app_id(Path::new("C:\\Tools\\app.exe")), None);
        let _ = std::fs::remove_dir_all(&lib);
    }

    #[test]
    fn sees_the_game_by_its_process_name() {
        assert!(game_running(&["steam.exe".into(), "escapefromtarkov.exe".into()]));
        assert!(!game_running(&["escapefromtarkov_be.exe".into()]));
    }
}
