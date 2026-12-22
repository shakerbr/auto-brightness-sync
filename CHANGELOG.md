# Changelog

## [v1.0.0] — 2026-12-23

### Added
- **Sync Slider Mode:** Direct `net.hadess.SensorProxy` (`ClaimLight`/`LightLevel`) lux-to-brightness engine with logarithmic perceptual curve, 1:1 Quick Settings slider sync, and complete separation from GNOME's native Automatic Screen Brightness setting.
- **GNOME Native Mode & Optional Three-Way Toggle:** Switch between `Sync Slider` and `GNOME Native`, or enable 3-way cycling (`Off → Sync Slider → GNOME Native → Off`) with distinct symbolic icons (`auto-brightness-symbolic.svg` and `auto-brightness-native-symbolic.svg`).
- **Gap-Proportional Smooth Glide:** Configurable `0.0–10.0s` full-range sine ease-in-out transitions (default `4.0s`) with a live animated preview in Preferences.
- **Dual-Thumb Brightness Range (`0% – 100%`):** Custom GTK4 dual-handle range slider paired with manual numeric inputs.
- **Quick Settings Control Styles:** Visual preview picker for **Slider Button** (aligned with the volume arrow), **Slider Icon** (clickable left sun icon), or **Quick Tile** (dedicated Quick Settings toggle).
- **Smart Automation:** Configurable manual-override auto-resume timer (`1–240 min`), **On Wake** / **On Unlock** actions (`Off` / `One-Shot` / `Turn On`), multi-monitor internal-panel-only targeting, configurable hover tooltip delay (default `3.0s`), and global shortcut (`Super+Alt+B`) with OSD feedback.
- **Native Adwaita Preferences UI:** Clean two-tab (`Brightness` | `Behavior`) GTK4/Libadwaita settings window with search, per-section reset, and toast notifications.
