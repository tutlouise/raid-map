//! Price check: a right-click while the game is in front and its pointer is showing (the
//! inventory, not aiming) reads the text around the pointer with Windows' own text recognition.
//! The page matches that text to an item and shows its price. Nothing of the game is read but
//! what is on the screen; the click still goes to the game.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, OnceLock};

/// One word the recognizer read, its box relative to the pointer, in screen pixels.
#[derive(Debug, Clone, Serialize)]
pub struct Word {
    pub text: String,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// A line of words.
#[derive(Debug, Clone, Serialize)]
pub struct Line {
    pub text: String,
    pub words: Vec<Word>,
}

static CLICKS: OnceLock<SyncSender<(i32, i32)>> = OnceLock::new();

/// The area read around the pointer: wide to the sides (the item's name pops up beside it),
/// mostly above (the cell's short name sits at its top).
const LEFT: i32 = 420;
const RIGHT: i32 = 520;
const UP: i32 = 220;
const DOWN: i32 = 110;

/// Starts the mouse watch and the reader. `on_read` gets the lines read for each check.
pub fn start(enabled: Arc<AtomicBool>, on_read: impl Fn(Vec<Line>) + Send + 'static) {
    let (tx, rx) = sync_channel::<(i32, i32)>(1);
    if CLICKS.set(tx).is_err() {
        return;
    }
    std::thread::spawn(move || {
        // SAFETY: COM for this thread, for the recognizer.
        unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0) };
        let mut engine = None;
        while let Ok((x, y)) = rx.recv() {
            if !enabled.load(Ordering::Relaxed) || !crate::game_in_front() || !pointer_showing() {
                continue;
            }
            let Some((pixels, left, top, w, h)) = capture(x, y) else { continue };
            if engine.is_none() {
                engine = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages().ok();
            }
            let Some(eng) = engine.as_ref() else { continue };
            if let Ok(lines) = read(eng, &pixels, w, h, left - x, top - y) {
                if !lines.is_empty() {
                    on_read(lines);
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

/// Reads the screen around (x, y) once and returns what it read: for checking the reader.
pub fn read_at(x: i32, y: i32) -> Vec<Line> {
    // SAFETY: COM for this thread, for the recognizer.
    unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), 0) };
    let Some((px, left, top, w, h)) = capture(x, y) else { return Vec::new() };
    let Ok(engine) = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages() else { return Vec::new() };
    read(&engine, &px, w, h, left - x, top - y).unwrap_or_default()
}

/// The hook only notes where a right button went down and passes the click on at once.
unsafe extern "system" fn on_mouse(code: i32, w: usize, l: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{CallNextHookEx, MSLLHOOKSTRUCT, WM_RBUTTONDOWN};
    if code >= 0 && w == WM_RBUTTONDOWN as usize {
        // SAFETY: for mouse messages l points at an MSLLHOOKSTRUCT.
        let m = unsafe { &*(l as *const MSLLHOOKSTRUCT) };
        if let Some(tx) = CLICKS.get() {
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

/// The screen around (x, y): BGRA pixels, its left and top, width and height.
fn capture(x: i32, y: i32) -> Option<(Vec<u8>, i32, i32, i32, i32)> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN};
    // SAFETY: GDI objects made here are released before returning; the buffer fits w*h*4.
    unsafe {
        let (vx, vy) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
        let (vw, vh) = (GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN));
        let left = (x - LEFT).max(vx);
        let top = (y - UP).max(vy);
        let w = ((x + RIGHT).min(vx + vw) - left).max(0);
        let h = ((y + DOWN).min(vy + vh) - top).max(0);
        if w < 16 || h < 16 {
            return None;
        }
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
        Some((px, left, top, w, h))
    }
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
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;
    let big = upscale2(px, w as usize, h as usize);
    let writer = DataWriter::new()?;
    writer.WriteBytes(&big)?;
    let buf = writer.DetachBuffer()?;
    let bmp = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, w * 2, h * 2)?;
    let res = engine.RecognizeAsync(&bmp)?.join()?;
    let mut lines = Vec::new();
    for line in res.Lines()? {
        let mut words = Vec::new();
        for word in line.Words()? {
            let r = word.BoundingRect()?;
            words.push(Word {
                text: word.Text()?.to_string(),
                x: (r.X / 2.0) as i32 + dx,
                y: (r.Y / 2.0) as i32 + dy,
                w: (r.Width / 2.0) as i32,
                h: (r.Height / 2.0) as i32,
            });
        }
        lines.push(Line { text: line.Text()?.to_string(), words });
    }
    Ok(lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upscale_doubles_each_pixel() {
        let px = [1, 2, 3, 4, 5, 6, 7, 8]; // 2 x 1
        let big = upscale2(&px, 2, 1);
        assert_eq!(big.len(), 4 * 2 * 4);
        assert_eq!(&big[0..8], &[1, 2, 3, 4, 1, 2, 3, 4]);
        assert_eq!(&big[16..24], &[1, 2, 3, 4, 1, 2, 3, 4], "second row repeats the first");
    }
}
