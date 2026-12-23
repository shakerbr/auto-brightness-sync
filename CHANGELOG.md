# Changelog

## [v1.1.0] — 2026-12-23

### Added
- **Live Sensor Readout:** Real-time `Ambient Light Sensor` row inside **Brightness Range** showing live `lux` and target `%`, plus a live white target dot directly on the `Min – Max` dual-thumb slider track.
- **Brightness Bias (`-25%` to `+25%`):** Offset slider to shift the perceptual curve brighter or dimmer before applying Min–Max guardrails.
- **Manual Override Modes (`Turn Off` | `Hold` | `Adaptive`):**
  - `Hold` *(iOS-style)* with configurable **Release Threshold** (`5–50%`, default `15%`).
  - `Adaptive` *(Android-style)* with live manual offset and **Reset Offset on Wake**.
- **Battery Dimming Offset:** Watches `org.freedesktop.UPower` (`OnBattery`) to reduce brightness by `5–40%` when unplugged and restore on AC.
- **Pause in Fullscreen:** Freezes auto-brightness during fullscreen videos/games and resumes smoothly on exit.
- **Animated Preferences UI & Reset Confirmation:** Smooth `Gtk.Revealer` slide transitions when showing/hiding conditional controls, plus a native confirmation dialog in the **Danger Zone** section.

### Improved
- **Smarter Sensing:** Added a `350ms` settle wait after `ClaimLight()` to avoid stale `0.0 lux` dips, plus a `650ms` downward shadow debounce while keeping upward brightening instant.
- **Preferences Polish:** Fixed Pango `&amp;` escaping on `Power & Fullscreen`, moved `Mode` underneath `Three-Way Toggle`, and refined native Libadwaita typography.

## [v1.0.0] — 2026-12-23

### Added
- **Sync Slider Mode:** Direct `net.hadess.SensorProxy` (`ClaimLight`/`LightLevel`) lux-to-brightness engine with logarithmic perceptual curve, 1:1 Quick Settings slider sync, and complete separation from GNOME's native Automatic Screen Brightness setting.
- **GNOME Native Mode & Optional Three-Way Toggle:** Switch between `Sync Slider` and `GNOME Native`, or enable 3-way cycling (`Off → Sync Slider → GNOME Native → Off`) with distinct symbolic icons (`auto-brightness-symbolic.svg` and `auto-brightness-native-symbolic.svg`).
- **Gap-Proportional Smooth Glide:** Configurable `0.0–10.0s` full-range sine ease-in-out transitions (default `4.0s`) with a live animated preview in Preferences.
- **Dual-Thumb Brightness Range (`0% – 100%`):** Custom GTK4 dual-handle range slider paired with manual numeric inputs.
- **Quick Settings Control Styles:** Visual preview picker for **Slider Button** (aligned with the volume arrow), **Slider Icon** (clickable left sun icon), or **Quick Tile** (dedicated Quick Settings toggle).
- **Smart Automation:** Configurable manual-override auto-resume timer (`1–240 min`), **On Wake** / **On Unlock** actions (`Off` / `One-Shot` / `Turn On`), multi-monitor internal-panel-only targeting, configurable hover tooltip delay (default `3.0s`), and global shortcut (`Super+Alt+B`) with OSD feedback.
- **Native Adwaita Preferences UI:** Clean two-tab (`Brightness` | `Behavior`) GTK4/Libadwaita settings window with search, per-section reset, and toast notifications.
