//! Price check: a right-click while the game is in front and its pointer is showing (the
//! inventory, not aiming) reads the text around the pointer with Windows' own text recognition.
//! The page matches that text to an item and shows its price. Nothing of the game is read but
//! what is on the screen; the click still goes to the game.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, OnceLock};

/// One word the recognizer read, its box relative to the pointer, in screen pixels.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Word {
    pub text: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// A line of words.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Line {
    pub text: String,
    pub words: Vec<Word>,
}

static CLICKS: OnceLock<SyncSender<(i32, i32)>> = OnceLock::new();
static LEFT_CLICKS: OnceLock<SyncSender<(i32, i32)>> = OnceLock::new();

/// The area read around the pointer, in inventory cells: the clicked item's short name sits in
/// its top-right corner (up to 6 cells right and 4.5 up for a long gun), its full name pops up
/// just below-right of the pointer.
const LEFT: f32 = 1.5;
const RIGHT: f32 = 6.0;
const UP: f32 = 4.5;
const DOWN: f32 = 2.0;

/// An inventory cell's side in screen pixels: 63 at 1080 lines, the game's UI grows with the
/// screen's height.
pub fn cell_px(screen_h: i32) -> f32 {
    63.0 * screen_h.max(480) as f32 / 1080.0
}

/// Starts the mouse watch and the reader. `on_read` gets the lines read for each check and the
/// cell size there.
pub fn start(enabled: Arc<AtomicBool>, on_read: impl Fn(Vec<Line>, f32) + Send + 'static) {
    let (tx, rx) = sync_channel::<(i32, i32)>(1);
    if CLICKS.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        // SAFETY: COM for this thread, for the recognizer.
        unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0) };
        // made now: the first one takes ~0.4 s, which the first check of a session waited for
        let engine = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().ok();
        while let Ok((x, y)) = rx.recv() {
            if !enabled.load(Ordering::Relaxed) || !crate::game_in_front() || !pointer_showing() {
                continue;
            }
            let Some((pixels, left, top, w, h, cell)) = capture(x, y) else { continue };
            let Some(eng) = engine.as_ref() else { continue };
            if let Ok(lines) = read(eng, &pixels, w, h, left - x, top - y) {
                if !lines.is_empty() {
                    on_read(lines, cell);
                }
            }
        }
    });
    std::thread::spawn(|| {
        use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, SetWindowsHookExW, MSG, WH_MOUSE_LL};
        // SAFETY: a low-level mouse hook on this thread, which then pumps its messages forever.
        unsafe {
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), GetModuleHandleW(std::ptr::null()), 0);
            if hook.is_null() {
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
        }
    });
}

/// Quest progress: a left click in the game's menus (never in a raid) reads the whole screen a
/// moment later, once the click has changed it, at most every 1.5 s. `on_read` gets the lines:
/// the Tasks screen shows each objective's count ("14/15"), which the game writes nowhere else.
pub fn start_tasks(enabled: Arc<AtomicBool>, in_raid: Arc<AtomicBool>, on_read: impl Fn(Vec<Line>, &[u8], i32, i32) + Send + 'static) {
    use std::sync::mpsc::RecvTimeoutError;
    use std::time::{Duration, Instant};
    let (tx, rx) = sync_channel::<(i32, i32)>(1);
    if LEFT_CLICKS.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        // SAFETY: COM for this thread, for the recognizer.
        unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0) };
        let engine = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().ok();
        let mut last: Option<Instant> = None;
        while let Ok(mut at) = rx.recv() {
            // the screen settles: wait until clicks stop for 0.5 s
            loop {
                match rx.recv_timeout(Duration::from_millis(500)) {
                    Ok(p) => at = p,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if last.is_some_and(|t| t.elapsed() < Duration::from_millis(1500))
                || !enabled.load(Ordering::Relaxed)
                || in_raid.load(Ordering::Relaxed)
                || !crate::game_in_front()
                || !pointer_showing()
            {
                continue;
            }
            last = Some(Instant::now());
            let Some(eng) = engine.as_ref() else { continue };
            let Some((ml, mt, mr, mb)) = monitor_at(at.0, at.1) else { continue };
            let (w, h) = (mr - ml, mb - mt);
            let Some(px) = grab(ml, mt, w, h) else { continue };
            if let Ok(lines) = read_scaled(eng, &px, w, h, 0, 0, 1) {
                if !lines.is_empty() {
                    on_read(lines, &px, w, h);
                }
            }
        }
    });
}

/// Reads a whole monitor once, as the quest progress read does: for checking it.
pub fn read_monitor(x: i32, y: i32) -> (Vec<Line>, Vec<u8>, i32, i32) {
    // SAFETY: COM for this thread; screen pixels as the app (tao) sees them.
    unsafe {
        windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0);
        windows_sys::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows_sys::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let Some((ml, mt, mr, mb)) = monitor_at(x, y) else { return (Vec::new(), Vec::new(), 0, 0) };
    let (w, h) = (mr - ml, mb - mt);
    let (Some(px), Ok(eng)) = (grab(ml, mt, w, h), windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages()) else { return (Vec::new(), Vec::new(), 0, 0) };
    let lines = read_scaled(&eng, &px, w, h, 0, 0, 1).unwrap_or_default();
    (lines, px, w, h)
}

/// Reads the screen around (x, y) once and returns what it read and the cell size: for checking
/// the reader.
pub fn read_at(x: i32, y: i32) -> (Vec<Line>, f32) {
    // SAFETY: COM for this thread, for the recognizer; screen pixels as the app (tao) sees them.
    unsafe {
        windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0);
        windows_sys::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows_sys::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let Some((px, left, top, w, h, cell)) = capture(x, y) else { return (Vec::new(), 0.0) };
    let Ok(engine) = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages() else { return (Vec::new(), cell) };
    (read(&engine, &px, w, h, left - x, top - y).unwrap_or_default(), cell)
}

/// The hook only notes where a right button went down and passes the click on at once.
unsafe extern "system" fn on_mouse(code: i32, w: usize, l: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{CallNextHookEx, MSLLHOOKSTRUCT, WM_LBUTTONUP, WM_RBUTTONDOWN};
    if code >= 0 && (w == WM_RBUTTONDOWN as usize || w == WM_LBUTTONUP as usize) {
        // SAFETY: for mouse messages l points at an MSLLHOOKSTRUCT.
        let m = unsafe { &*(l as *const MSLLHOOKSTRUCT) };
        let to = if w == WM_RBUTTONDOWN as usize { CLICKS.get() } else { LEFT_CLICKS.get() };
        if let Some(tx) = to {
            let _ = tx.try_send((m.pt.x, m.pt.y));
        }
    }
    unsafe { CallNextHookEx(std::ptr::null_mut(), code, w, l) }
}

/// Whether the pointer is drawn: in the inventory it is, while aiming in a raid it isn't.
fn pointer_showing() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorInfo, CURSORINFO, CURSOR_SHOWING};
    // SAFETY: a CURSORINFO with its size set.
    let mut ci: CURSORINFO = unsafe { std::mem::zeroed() };
    ci.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
    unsafe { GetCursorInfo(&mut ci) != 0 && ci.flags & CURSOR_SHOWING != 0 }
}

/// The monitor (x, y) is on: left, top, right, bottom.
fn monitor_at(x: i32, y: i32) -> Option<(i32, i32, i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    // SAFETY: a MONITORINFO with its size set.
    unsafe {
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST), &mut mi) == 0 {
            return None;
        }
        let m = mi.rcMonitor;
        Some((m.left, m.top, m.right, m.bottom))
    }
}

/// The screen around (x, y) on its monitor: BGRA pixels, its left and top, width and height,
/// and the inventory cell size there.
fn capture(x: i32, y: i32) -> Option<(Vec<u8>, i32, i32, i32, i32, f32)> {
    let (ml, mt, mr, mb) = monitor_at(x, y)?;
    let cell = cell_px(mb - mt);
    let span = |cells: f32| (cells * cell).round() as i32;
    let left = (x - span(LEFT)).max(ml);
    let top = (y - span(UP)).max(mt);
    let w = ((x + span(RIGHT)).min(mr) - left).max(0);
    let h = ((y + span(DOWN)).min(mb) - top).max(0);
    if w < 16 || h < 16 {
        return None;
    }
    Some((grab(left, top, w, h)?, left, top, w, h, cell))
}

/// The screen's pixels in a rectangle, BGRA.
fn grab(left: i32, top: i32, w: i32, h: i32) -> Option<Vec<u8>> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
    };
    // SAFETY: GDI objects made here are released before returning; the buffer fits w*h*4.
    unsafe {
        let screen = GetDC(std::ptr::null_mut());
        let dc = CreateCompatibleDC(screen);
        let bmp = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(dc, bmp as _);
        let ok = BitBlt(dc, 0, 0, w, h, screen, left, top, SRCCOPY | CAPTUREBLT) != 0;
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..std::mem::zeroed()
        };
        let mut px = vec![0u8; (w * h * 4) as usize];
        let got = ok && GetDIBits(dc, bmp, 0, h as u32, px.as_mut_ptr().cast(), &mut info, DIB_RGB_COLORS) != 0;
        SelectObject(dc, old);
        DeleteObject(bmp as _);
        DeleteDC(dc);
        ReleaseDC(std::ptr::null_mut(), screen);
        if !got {
            return None;
        }
        for a in px.iter_mut().skip(3).step_by(4) {
            *a = 255;
        }
        Some(px)
    }
}

/// Reads a saved picture (`bmp`'s own layout) as the quest reader reads the screen.
pub fn read_bmp(bytes: &[u8]) -> Option<(Vec<Line>, Vec<u8>, i32, i32)> {
    let w = i32::from_le_bytes(bytes.get(18..22)?.try_into().ok()?);
    let h = -i32::from_le_bytes(bytes.get(22..26)?.try_into().ok()?);
    let px = bytes.get(54..54 + (w * h * 4) as usize)?.to_vec();
    // SAFETY: COM for this thread, for the recognizer.
    unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0) };
    let eng = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().ok()?;
    let lines = read_scaled(&eng, &px, w, h, 0, 0, 1).ok()?;
    Some((lines, px, w, h))
}

/// A BGRA picture as a 32-bit BMP: the last Tasks screen read is kept, to check the reader.
pub fn bmp(px: &[u8], w: i32, h: i32) -> Vec<u8> {
    let size = (w * h * 4) as u32;
    let mut out = Vec::with_capacity(54 + size as usize);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(54 + size).to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&(-h).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&[0; 16]);
    out.extend_from_slice(&px[..(size as usize).min(px.len())]);
    out
}

/// Doubles a picture's size: the game's small text reads far better larger.
pub fn upscale2(px: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 16];
    for y in 0..h * 2 {
        for x in 0..w * 2 {
            let s = ((y / 2) * w + x / 2) * 4;
            let d = (y * w * 2 + x) * 4;
            out[d..d + 4].copy_from_slice(&px[s..s + 4]);
        }
    }
    out
}

fn read(engine: &windows::Media::Ocr::OcrEngine, px: &[u8], w: i32, h: i32, dx: i32, dy: i32) -> windows::core::Result<Vec<Line>> {
    read_scaled(engine, &upscale2(px, w as usize, h as usize), w, h, dx, dy, 2)
}

/// Reads a picture `scale` times the size of the screen's `w` x `h`; boxes come back in screen
/// pixels relative to (dx, dy).
fn read_scaled(engine: &windows::Media::Ocr::OcrEngine, big: &[u8], w: i32, h: i32, dx: i32, dy: i32, scale: i32) -> windows::core::Result<Vec<Line>> {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;
    let writer = DataWriter::new()?;
    writer.WriteBytes(big)?;
    let buf = writer.DetachBuffer()?;
    let bmp = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, w * scale, h * scale)?;
    let res = engine.RecognizeAsync(&bmp)?.join()?;
    let mut lines = Vec::new();
    for line in res.Lines()? {
        let mut words = Vec::new();
        for word in line.Words()? {
            let r = word.BoundingRect()?;
            words.push(Word {
                text: word.Text()?.to_string(),
                x: (r.X / scale as f32) as i32 + dx,
                y: (r.Y / scale as f32) as i32 + dy,
                w: (r.Width / scale as f32) as i32,
                h: (r.Height / scale as f32) as i32,
            });
        }
        lines.push(Line { text: line.Text()?.to_string(), words });
    }
    Ok(lines)
}

/// Every item's names, normalized, and its size in cells.
#[derive(Default)]
pub struct Index {
    full: HashMap<String, String>,
    full_loose: HashMap<String, String>,
    /// full names by length, for a near miss
    by_len: HashMap<usize, Vec<String>>,
    short: HashMap<String, Vec<String>>,
    short_loose: HashMap<String, Vec<String>>,
    size: HashMap<String, (i32, i32)>,
}

/// Lower case letters and digits only.
pub fn norm(s: &str) -> String {
    s.chars().flat_map(char::to_lowercase).filter(|c| c.is_alphanumeric()).collect()
}

/// The letters the game's font makes look alike, as one: 0 O Ø, 1 I l, 5 S, 8 B, 2 Z.
pub fn loose(n: &str) -> String {
    n.chars()
        .map(|c| match c {
            'o' | 'ø' => '0',
            'i' | 'l' => '1',
            's' => '5',
            'b' => '8',
            'z' => '2',
            c => c,
        })
        .collect()
}

impl Index {
    pub fn add(&mut self, id: &str, name: &str, short: &str, size: (i32, i32)) {
        let n = norm(name);
        let n_chars = n.chars().count();
        if n_chars >= 4 && !self.full.contains_key(&n) {
            self.full.insert(n.clone(), id.to_string());
            self.full_loose.entry(loose(&n)).or_insert_with(|| id.to_string());
            self.by_len.entry(n_chars).or_default().push(n);
        }
        let s = norm(short);
        if !s.is_empty() {
            self.short.entry(s.clone()).or_default().push(id.to_string());
            self.short_loose.entry(loose(&s)).or_default().push(id.to_string());
        }
        self.size.insert(id.to_string(), (size.0.max(1), size.1.max(1)));
    }

    fn full_near(&self, n: &str) -> Option<(&String, f32)> {
        let len = n.chars().count();
        let mut best: Option<(&String, f32)> = None;
        for l in len.saturating_sub(2)..=len + 2 {
            for name in self.by_len.get(&l).into_iter().flatten() {
                let r = 1.0 - lev(n, name) as f32 / len.max(l) as f32;
                if r >= 0.88 && best.is_none_or(|b| r > b.1) {
                    best = self.full.get(name).map(|id| (id, r));
                }
            }
        }
        best
    }
}

fn lev(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != *cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}

/// The item the right-click was on, from the words read around the pointer (boxes relative to
/// it, in pixels) and the cell size. In order:
/// 1. a full name in the hover box just below-right of the pointer;
/// 2. a short name sitting where an item of its size, with the pointer inside it, has its
///    name: the cell's top-right corner (a name in a neighbour's corner puts the pointer
///    outside that neighbour);
/// 3. the short name nearest above and right of the pointer.
///
/// Before 0.10.0 any name in a 940 x 330 area counted, a full name anywhere beating the cell's
/// own short name, and only quest, hideout and this map's items were known.
pub fn find(lines: &[Line], cell: f32, ix: &Index) -> Option<String> {
    let c = cell.max(20.0);
    let mut best: Option<(f32, String)> = None;
    let mut offer = |score: f32, id: &String| {
        if best.as_ref().is_none_or(|b| score > b.0) {
            best = Some((score, id.clone()));
        }
    };
    for line in lines {
        let ws = &line.words;
        for i in 0..ws.len() {
            let mut text = String::new();
            for j in i..ws.len().min(i + 14) {
                text.push_str(&ws[j].text);
                let n = norm(&text);
                if n.is_empty() {
                    continue;
                }
                let (x, y) = (ws[i].x as f32, ws[i].y.min(ws[j].y) as f32);
                let right = (ws[j].x + ws[j].w) as f32;
                let mid = (x + right) / 2.0;
                // 1: the hover box with the full name
                // below the pointer's tip: a cell's own name sits above it, and is a full name too (Bolts)
                let hover = x > -c && x < 2.5 * c && y >= 0.0 && y < 1.8 * c;
                if hover && n.chars().count() >= 4 {
                    let near = (mid.abs() + y.abs()) / c;
                    if let Some(id) = ix.full.get(&n) {
                        offer(300.0 - near, id);
                    } else if let Some(id) = ix.full_loose.get(&loose(&n)) {
                        offer(290.0 - near, id);
                    } else if n.chars().count() >= 10 {
                        if let Some((id, r)) = ix.full_near(&n) {
                            offer(270.0 + 10.0 * r - near, id);
                        }
                    }
                }
                // 2 and 3: a short name in a cell's corner
                let exact = ix.short.get(&n);
                let ids = exact.or_else(|| if n.chars().count() >= 3 { ix.short_loose.get(&loose(&n)) } else { None });
                let Some(ids) = ids else { continue };
                let quality = if exact.is_some() { 1.0 } else { 0.5 };
                // the item's top-right corner, from its name's box
                let (cr, ct) = (right + 0.1 * c, y - 0.15 * c);
                let slack = 0.2 * c;
                for id in ids {
                    let (w, h) = ix.size.get(id).copied().unwrap_or((1, 1));
                    let fits = |w: i32, h: i32| {
                        let (l, b) = (cr - w as f32 * c, ct + h as f32 * c);
                        l - slack <= 0.0 && 0.0 <= cr + slack && ct - slack <= 0.0 && 0.0 <= b + slack
                    };
                    // turned on its side is rarer; of two that fit, the nearer corner
                    let corner = (cr.max(0.0) + (-ct).max(0.0)) / c * 0.3;
                    if fits(w, h) {
                        offer(200.0 + quality * 10.0 - corner, id);
                    } else if fits(h, w) {
                        offer(197.0 + quality * 10.0 - corner, id);
                    } else if right > -0.2 * c && y < 0.2 * c && y > -UP * c {
                        offer(100.0 + quality * 10.0 - (right.max(0.0) + (-y).max(0.0)) / c, id);
                    }
                }
            }
        }
    }
    best.map(|b| b.1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word(text: &str, x: i32, y: i32, w: i32) -> Line {
        Line { text: text.into(), words: vec![Word { text: text.into(), x, y, w, h: 12 }] }
    }

    fn index() -> Index {
        let mut ix = Index::default();
        ix.add("mag", "AK-74 5.45x39 6L20 30-round magazine", "6L20", (1, 2));
        ix.add("salewa", "Salewa first aid kit", "Salewa", (1, 2));
        ix.add("bolts", "Bolts", "Bolts", (1, 1));
        ix.add("scavbp", "Scav backpack", "ScavBP", (4, 5));
        ix.add("akm", "Kalashnikov AKM 7.62x39 assault rifle", "AKM", (5, 2));
        ix.add("pm", "Makarov PM 9x18PM pistol", "PM", (2, 1));
        ix
    }

    #[test]
    fn the_name_in_the_clicked_cells_corner_wins_over_its_neighbours() {
        let c = cell_px(1440); // 84 px
        // pointer in the middle of a 1x1 cell: its name ~10 px from the cell's top, right aligned
        let lines = vec![
            word("Bolts", 0, -32, 30),        // own corner: right edge +30, the cell's right ~ +42
            word("Salewa", 84, -32, 40),      // the cell to the right
            word("6L20", -60, -32, 30),       // the cell to the left
            word("ScavBP", 160, -200, 50),    // something up and right
        ];
        assert_eq!(find(&lines, c, &index()).as_deref(), Some("bolts"));
    }

    #[test]
    fn a_big_item_clicked_low_and_left_is_still_found_by_its_size() {
        let c = cell_px(1440);
        // a 5x2 rifle: pointer in its bottom-left cell, its name at the top-right, 4 cells right
        let lines = vec![word("AKM", 4 * 84 - 10, -84 - 32, 34), word("Bolts", 20, -84 - 32 - 84, 30)];
        assert_eq!(find(&lines, c, &index()).as_deref(), Some("akm"));
    }

    #[test]
    fn the_hover_box_names_the_item_and_look_alike_letters_still_match() {
        let c = cell_px(1440);
        let lines = vec![
            Line { text: "Salewa first aid kit".into(), words: ["Salewa", "first", "aid", "kit"].iter().enumerate().map(|(i, t)| Word { text: t.to_string(), x: 20 + 50 * i as i32, y: 24, w: 45, h: 12 }).collect() },
            word("Bolts", 0, -32, 30),
        ];
        assert_eq!(find(&lines, c, &index()).as_deref(), Some("salewa"));
        // a misread letter in a long hover name
        let bitcoin = Line { text: "Physlcal Bitcoin".into(), words: vec![Word { text: "Physlcal".into(), x: 16, y: 20, w: 60, h: 12 }, Word { text: "Bitcoin".into(), x: 80, y: 20, w: 50, h: 12 }] };
        let mut ix = index();
        ix.add("btc", "Physical Bitcoin", "0.2BTC", (1, 1));
        assert_eq!(find(&[bitcoin], c, &ix).as_deref(), Some("btc"));
        // the font's 0 read as O, its 1 as l: 6L2O -> the magazine (1x2: pointer in its top cell)
        assert_eq!(find(&[word("6L2O", -10, -32, 30)], c, &index()).as_deref(), Some("mag"));
    }

    #[test]
    fn a_slot_header_or_far_text_finds_nothing() {
        let c = cell_px(1440);
        let lines = vec![word("BACKPACK", -191, -68, 94), word("ScavBP", -152, -42, 60)];
        assert_eq!(find(&lines, c, &index()), None, "both sit left of the pointer: another cell");
    }

    #[test]
    fn upscale_doubles_each_pixel() {
        let px = [1, 2, 3, 4, 5, 6, 7, 8]; // 2 x 1
        let big = upscale2(&px, 2, 1);
        assert_eq!(big.len(), 4 * 2 * 4);
        assert_eq!(&big[0..8], &[1, 2, 3, 4, 1, 2, 3, 4]);
        assert_eq!(&big[16..24], &[1, 2, 3, 4, 1, 2, 3, 4], "second row repeats the first");
    }

    #[test]
    fn long_item_names_past_eight_words_still_match() {
        let c = cell_px(1440);
        let mut ix = index();
        let full = "Kalashnikov AK-74N 5.45x39 assault rifle with Zenit B-33 dust cover";
        ix.add("aklong", full, "AK74N", (5, 2));
        let ws: Vec<Word> = full
            .split_whitespace()
            .enumerate()
            .map(|(i, t)| Word { text: t.to_string(), x: 12 + 30 * i as i32, y: 20, w: 28, h: 12 })
            .collect();
        let lines = vec![Line { text: full.into(), words: ws }];
        assert_eq!(find(&lines, c, &ix).as_deref(), Some("aklong"));
    }
}
