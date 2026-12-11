//! The main monitor while the game runs: a resolution, a Windows scale and AMD Radeon Super
//! Resolution, put back as they were when the game closes. What was there before is written to
//! disk first, so a crash or a power cut is undone at the next start.

use serde::{Deserialize, Serialize};
use std::path::Path;

/// What the main monitor was before the game: restored when it closes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Saved {
    pub width: u32,
    pub height: u32,
    pub hz: u32,
    pub scale: Option<u32>,
    pub rsr: Option<bool>,
}

/// What to set while the game runs. Each part is optional.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Profile {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub scale: Option<u32>,
    pub rsr: Option<bool>,
}

impl Profile {
    pub fn is_empty(&self) -> bool {
        (self.width.is_none() || self.height.is_none()) && self.scale.is_none() && self.rsr.is_none()
    }
}

/// Windows' scale steps, in the order its relative values count them.
const SCALES: [u32; 12] = [100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500];

/// The relative value Windows takes for `want` percent, from the recommended step (`rec`, the index
/// of the recommended scale) and the allowed range.
pub fn scale_rel(want: u32, rec: i32, min: i32, max: i32) -> Option<i32> {
    let i = SCALES.iter().position(|&s| s == want)? as i32;
    let rel = i - rec;
    (min..=max).contains(&rel).then_some(rel)
}

pub fn scale_of(rec: i32, cur: i32) -> Option<u32> {
    SCALES.get(usize::try_from(rec + cur).ok()?).copied()
}

pub fn load_saved(path: &Path) -> Option<Saved> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

#[cfg(windows)]
mod win {
    use super::*;
    use windows_sys::Win32::Devices::Display::{
        DisplayConfigGetDeviceInfo, DisplayConfigSetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
        DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
    };
    use windows_sys::Win32::Foundation::LUID;
    use windows_sys::Win32::Graphics::Gdi::{
        ChangeDisplaySettingsExW, EnumDisplayDevicesW, EnumDisplaySettingsW, CDS_UPDATEREGISTRY, DEVMODEW, DISPLAY_DEVICEW, DISP_CHANGE_SUCCESSFUL, DM_DISPLAYFREQUENCY,
        DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS,
    };

    fn wide_str(w: &[u16]) -> String {
        let n = w.iter().position(|&c| c == 0).unwrap_or(w.len());
        String::from_utf16_lossy(&w[..n])
    }

    /// The main monitor's device name (\\.\DISPLAY1).
    pub fn primary() -> Option<Vec<u16>> {
        const PRIMARY: u32 = 0x4;
        for i in 0.. {
            // SAFETY: a zeroed DISPLAY_DEVICEW with its size set.
            let mut d: DISPLAY_DEVICEW = unsafe { std::mem::zeroed() };
            d.cb = std::mem::size_of::<DISPLAY_DEVICEW>() as u32;
            if unsafe { EnumDisplayDevicesW(std::ptr::null(), i, &mut d, 0) } == 0 {
                return None;
            }
            if d.StateFlags & PRIMARY != 0 {
                let n = d.DeviceName.iter().position(|&c| c == 0).unwrap_or(32);
                let mut v = d.DeviceName[..n].to_vec();
                v.push(0);
                return Some(v);
            }
        }
        None
    }

    pub fn mode(dev: &[u16]) -> Option<(u32, u32, u32)> {
        // SAFETY: a zeroed DEVMODEW with its size set; dev is NUL-terminated.
        let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
        dm.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        if unsafe { EnumDisplaySettingsW(dev.as_ptr(), ENUM_CURRENT_SETTINGS, &mut dm) } == 0 {
            return None;
        }
        Some((dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency))
    }

    /// Whether the monitor offers this size at this refresh rate.
    fn has_mode(dev: &[u16], w: u32, h: u32, hz: u32) -> bool {
        for i in 0.. {
            // SAFETY: as in mode().
            let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
            dm.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
            if unsafe { EnumDisplaySettingsW(dev.as_ptr(), i, &mut dm) } == 0 {
                return false;
            }
            if dm.dmPelsWidth == w && dm.dmPelsHeight == h && dm.dmDisplayFrequency == hz {
                return true;
            }
        }
        false
    }

    pub fn set_mode(dev: &[u16], w: u32, h: u32, hz: u32) -> bool {
        // SAFETY: as in mode().
        let mut dm: DEVMODEW = unsafe { std::mem::zeroed() };
        dm.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        dm.dmPelsWidth = w;
        dm.dmPelsHeight = h;
        dm.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT;
        if hz > 0 && has_mode(dev, w, h, hz) {
            dm.dmDisplayFrequency = hz;
            dm.dmFields |= DM_DISPLAYFREQUENCY;
        }
        unsafe { ChangeDisplaySettingsExW(dev.as_ptr(), &dm, std::ptr::null_mut(), CDS_UPDATEREGISTRY, std::ptr::null()) == DISP_CHANGE_SUCCESSFUL }
    }

    #[repr(C)]
    struct DpiGet {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        min: i32,
        cur: i32,
        max: i32,
    }

    #[repr(C)]
    struct DpiSet {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        rel: i32,
    }

    /// The display source (adapter, id) behind a GDI device name.
    fn source(dev: &[u16]) -> Option<(LUID, u32)> {
        let name = wide_str(dev);
        let (mut np, mut nm) = (0u32, 0u32);
        // SAFETY: buffers sized as Windows asks; structs zeroed with their header sizes set.
        unsafe {
            if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut np, &mut nm) != 0 {
                return None;
            }
            let mut paths: Vec<DISPLAYCONFIG_PATH_INFO> = vec![std::mem::zeroed(); np as usize];
            let mut modes: Vec<DISPLAYCONFIG_MODE_INFO> = vec![std::mem::zeroed(); nm as usize];
            if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut np, paths.as_mut_ptr(), &mut nm, modes.as_mut_ptr(), std::ptr::null_mut()) != 0 {
                return None;
            }
            for p in &paths[..np as usize] {
                let mut s: DISPLAYCONFIG_SOURCE_DEVICE_NAME = std::mem::zeroed();
                s.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
                s.header.size = std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
                s.header.adapterId = p.sourceInfo.adapterId;
                s.header.id = p.sourceInfo.id;
                if DisplayConfigGetDeviceInfo(&mut s.header) == 0 && wide_str(&s.viewGdiDeviceName) == name {
                    return Some((p.sourceInfo.adapterId, p.sourceInfo.id));
                }
            }
        }
        None
    }

    /// (recommended index, current relative, min relative, max relative)
    fn dpi(dev: &[u16]) -> Option<(LUID, u32, i32, i32, i32, i32)> {
        let (adapter, id) = source(dev)?;
        // SAFETY: the undocumented get-scale request (-3) Windows' own Settings app uses.
        let mut g: DpiGet = unsafe { std::mem::zeroed() };
        g.header.r#type = -3;
        g.header.size = std::mem::size_of::<DpiGet>() as u32;
        g.header.adapterId = adapter;
        g.header.id = id;
        if unsafe { DisplayConfigGetDeviceInfo(&mut g.header) } != 0 {
            return None;
        }
        Some((adapter, id, g.min.abs(), g.cur, g.min, g.max))
    }

    pub fn scale(dev: &[u16]) -> Option<u32> {
        let (_, _, rec, cur, _, _) = dpi(dev)?;
        scale_of(rec, cur)
    }

    pub fn set_scale(dev: &[u16], want: u32) -> bool {
        let Some((adapter, id, rec, _, min, max)) = dpi(dev) else { return false };
        let Some(rel) = scale_rel(want, rec, min, max) else { return false };
        // SAFETY: the matching set-scale request (-4).
        let mut s: DpiSet = unsafe { std::mem::zeroed() };
        s.header.r#type = -4;
        s.header.size = std::mem::size_of::<DpiSet>() as u32;
        s.header.adapterId = adapter;
        s.header.id = id;
        s.rel = rel;
        unsafe { DisplayConfigSetDeviceInfo(&s.header) == 0 }
    }

    /// AMD Radeon Super Resolution through AMD's ADLX, which ships with the driver. None when
    /// there is no AMD driver or it can't do RSR.
    pub fn rsr(set: Option<bool>) -> Option<bool> {
        use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
        type Init = unsafe extern "C" fn(u64, *mut *mut *const usize) -> i32;
        type Term = unsafe extern "C" fn() -> i32;
        type GetObj = unsafe extern "system" fn(*mut *const usize, *mut *mut *const usize) -> i32;
        type GetBool = unsafe extern "system" fn(*mut *const usize, *mut u8) -> i32;
        type SetBool = unsafe extern "system" fn(*mut *const usize, u8) -> i32;
        type Release = unsafe extern "system" fn(*mut *const usize) -> i32;
        type QueryVersion = unsafe extern "C" fn(*mut u64) -> i32;
        let dll: Vec<u16> = "amdadlx64.dll\0".encode_utf16().collect();
        // SAFETY: the calls follow ADLX's C interface (ISystem.h, I3DSettings.h): a vtable
        // pointer first in each object, slots in header order, objects released after use.
        unsafe {
            let lib = LoadLibraryW(dll.as_ptr());
            if lib.is_null() {
                return None;
            }
            let init: Init = std::mem::transmute(GetProcAddress(lib, c"ADLXInitialize".as_ptr().cast())?);
            let term: Term = std::mem::transmute(GetProcAddress(lib, c"ADLXTerminate".as_ptr().cast())?);
            // ask for the version this driver's ADLX is: the interfaces used are in every one
            let query: QueryVersion = std::mem::transmute(GetProcAddress(lib, c"ADLXQueryFullVersion".as_ptr().cast())?);
            let mut version = 0u64;
            if query(&mut version) != 0 {
                return None;
            }
            let mut system: *mut *const usize = std::ptr::null_mut();
            if init(version, &mut system) != 0 || system.is_null() {
                return None;
            }
            let slot = |obj: *mut *const usize, i: usize| *(*obj).add(i);
            let mut out = None;
            let mut services: *mut *const usize = std::ptr::null_mut();
            // IADLXSystem: GetHybridGraphicsType, GetGPUs, QueryInterface, GetDisplaysServices,
            // GetDesktopsServices, GetGPUsChangedHandling, EnableLog, Get3DSettingsServices
            let get3d: GetObj = std::mem::transmute(slot(system, 7));
            if get3d(system, &mut services) == 0 && !services.is_null() {
                let mut r: *mut *const usize = std::ptr::null_mut();
                // IADLX3DSettingsServices: Acquire, Release, QueryInterface, then 11 per-GPU
                // getters, GetRadeonSuperResolution at 14
                let get_rsr: GetObj = std::mem::transmute(slot(services, 14));
                if get_rsr(services, &mut r) == 0 && !r.is_null() {
                    // IADLX3DRadeonSuperResolution: Acquire, Release, QueryInterface, IsSupported,
                    // IsEnabled, SetEnabled
                    let supported = std::mem::transmute::<usize, GetBool>(slot(r, 3));
                    let enabled = std::mem::transmute::<usize, GetBool>(slot(r, 4));
                    let set_enabled: SetBool = std::mem::transmute(slot(r, 5));
                    let mut ok = 0u8;
                    if supported(r, &mut ok) == 0 && ok != 0 {
                        if let Some(on) = set {
                            set_enabled(r, on as u8);
                        }
                        let mut now = 0u8;
                        if enabled(r, &mut now) == 0 {
                            out = Some(now != 0);
                        }
                    }
                    let release: Release = std::mem::transmute(slot(r, 1));
                    release(r);
                }
                let release: Release = std::mem::transmute(slot(services, 1));
                release(services);
            }
            term();
            out
        }
    }
}

/// Puts the profile on the main monitor; returns what was there, already written to `save_to`.
#[cfg(windows)]
pub fn apply(p: &Profile, save_to: &Path) -> Option<Saved> {
    if p.is_empty() || save_to.exists() {
        return None; // already applied (a restart while the game ran): keep the first saved state
    }
    let dev = win::primary()?;
    let (width, height, hz) = win::mode(&dev)?;
    let saved = Saved { width, height, hz, scale: win::scale(&dev), rsr: if p.rsr.is_some() { win::rsr(None) } else { None } };
    std::fs::write(save_to, serde_json::to_vec(&saved).ok()?).ok()?;
    if let Some(on) = p.rsr {
        win::rsr(Some(on));
    }
    if let (Some(w), Some(h)) = (p.width, p.height) {
        if (w, h) != (width, height) {
            win::set_mode(&dev, w, h, hz);
        }
    }
    // the scale steps depend on the resolution: set it after
    if let Some(s) = p.scale {
        if win::scale(&dev) != Some(s) {
            win::set_scale(&dev, s);
        }
    }
    Some(saved)
}

/// Puts back what `apply` saved, and forgets it.
#[cfg(windows)]
pub fn restore(save_from: &Path) -> bool {
    let Some(s) = load_saved(save_from) else { return false };
    let Some(dev) = win::primary() else { return false };
    if win::mode(&dev).is_some_and(|(w, h, _)| (w, h) != (s.width, s.height)) {
        win::set_mode(&dev, s.width, s.height, s.hz);
    }
    if let Some(sc) = s.scale {
        if win::scale(&dev) != Some(sc) {
            win::set_scale(&dev, sc);
        }
    }
    if let Some(on) = s.rsr {
        win::rsr(Some(on));
    }
    let _ = std::fs::remove_file(save_from);
    true
}

/// The main monitor now: [width, height, scale, rsr], for the settings page.
#[cfg(windows)]
pub fn now() -> serde_json::Value {
    let dev = win::primary();
    let mode = dev.as_ref().and_then(|d| win::mode(d));
    serde_json::json!({
        "width": mode.map(|m| m.0), "height": mode.map(|m| m.1), "hz": mode.map(|m| m.2),
        "scale": dev.as_ref().and_then(|d| win::scale(d)), "rsr": win::rsr(None),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scale_steps_count_from_the_recommended_one() {
        // a 4K screen recommends 150 % (index 2): 125 % is one step down
        assert_eq!(scale_rel(125, 2, -2, 9), Some(-1));
        assert_eq!(scale_of(2, -1), Some(125));
        assert_eq!(scale_of(1, 0), Some(125));
        assert_eq!(scale_rel(100, 1, -1, 5), Some(-1));
        assert_eq!(scale_rel(300, 1, -1, 2), None, "past the largest Windows allows");
        assert_eq!(scale_rel(110, 1, -1, 5), None, "not a Windows step");
    }

    #[test]
    fn a_profile_with_nothing_set_does_nothing() {
        assert!(Profile::default().is_empty());
        assert!(Profile { width: Some(2560), ..Default::default() }.is_empty(), "a width without a height");
        assert!(!Profile { scale: Some(125), ..Default::default() }.is_empty());
    }
}
