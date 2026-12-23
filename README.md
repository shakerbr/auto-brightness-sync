<div align="center">

<img src="assets/logo.svg" alt="Auto Brightness Sync Logo" width="112" height="112" />

# Auto Brightness Sync

**Phone-style automatic screen brightness for GNOME Shell 48–51.**  
Moves your Quick Settings brightness slider 1:1 with ambient light, glides smoothly based on brightness gap, and keeps GNOME's native setting cleanly separate.

[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-48%20%7C%2049%20%7C%2050%20%7C%2051-4A86CF?style=for-the-badge&logo=gnome&logoColor=white)](https://extensions.gnome.org/)
[![Wayland & X11](https://img.shields.io/badge/Session-Wayland%20%26%20X11-26A269?style=for-the-badge)](https://wayland.freedesktop.org/)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-E66100?style=for-the-badge)](LICENSE)
[![Release](https://img.shields.io/github/v/release/shakerbr/auto-brightness-sync?style=for-the-badge&color=813D9C)](https://github.com/shakerbr/auto-brightness-sync/releases)

<br />

<img src="assets/banner.svg" alt="Auto Brightness Sync Quick Settings Preview" width="840" />

</div>

---

## Why?

By default, GNOME's **Settings → Power → Automatic Screen Brightness** applies an invisible ambient bias underneath your brightness slider—so the screen gets brighter or dimmer while the slider never moves.

**Auto Brightness Sync** gives you real phone-style automatic brightness directly on your laptop:
- Reads live `lux` directly from `iio-sensor-proxy` (`net.hadess.SensorProxy`) with zero monkey-patching of GNOME's `BrightnessManager`.
- Moves the actual Quick Settings brightness slider 1:1 with screen brightness—without touching GNOME's native **Automatic Screen Brightness** setting.
- Manually dragging the slider or pressing brightness keys immediately hands control back to you.

---

## Visual Overview

<p align="center">
  <img src="assets/control-styles.svg" alt="Quick Settings Control Styles and Three-Way Toggle States" width="840" />
</p>

<p align="center">
  <img src="assets/lux-curve.svg" alt="Perceptual Lux Curve and Gap-Proportional Smooth Glide" width="840" />
</p>

---

## Features

- **Two Independent Modes + Optional Three-Way Toggle**
  - **Sync Slider** *(default)*: Direct lux-to-slider control with logarithmic perceptual mapping, smooth glide, and min/max guardrails.
  - **GNOME Native**: Controls GNOME's built-in **Settings → Power → Automatic Screen Brightness**.
  - **Three-Way Toggle**: Optionally cycle **Off → Sync Slider → GNOME Native → Off** from a single button or shortcut, with distinct icons for each state.
- **Gap-Proportional Smooth Glide (`0–10s`)**
  - Sine ease-in-out animation scaled by brightness distance—small tweaks stay snappy while big `0% → 90%` jumps glide smoothly. Includes a live preview in Preferences.
- **Single Dual-Thumb Brightness Range (`0% – 100%`) & Bias (`-25%` to `+25%`)**
  - Set personal floor and ceiling guardrails with a custom dual-handle slider (showing a live sensor target dot on the track) or direct numeric inputs, plus a **Brightness Bias** slider to tune the curve to your panel and eyes.
- **Live Sensor Readout in Preferences**
  - Displays real-time `lux` and calculated target brightness directly inside **Brightness Range** while tuning your settings.
- **Three Mutually Exclusive Quick Settings Styles**
  - **Slider Button**: Aligned accent toggle button right next to the Quick Settings brightness slider.
  - **Slider Icon**: Makes the left brightness icon clickable (icon-only swap).
  - **Quick Tile**: Dedicated `Auto Brightness` tile alongside Wi-Fi and Bluetooth.
- **Flexible Manual Override Modes**
  - **Turn Off** *(default)*: Manual slider/key changes turn Auto OFF, with optional **Auto-Resume After Delay** (`1–240 min`).
  - **Hold** *(iOS-style)*: Holds your manual level until ambient light shifts past your **Release Threshold** (`5–50%`).
  - **Adaptive** *(Android-style)*: Keeps your manual nudge as a live offset while continuing to glide with room lighting (with optional **Reset Offset on Wake**).
- **Smart Automation & Power Awareness**
  - **Battery Dimming Offset**: Automatically reduces brightness by `5–40%` when unplugged via `UPower` and restores on AC.
  - **Pause in Fullscreen**: Freezes auto-brightness during fullscreen videos or games and resumes smoothly on exit.
  - **Wake & Unlock Actions**: Choose **Off**, **One-Shot** (brief calibration for the new room, then turns off), or **Turn On**.
  - **Internal Panel Only**: Targets only the built-in laptop panel (`eDP`/`LVDS`/`DSI`) when external monitors are connected.
  - **Shadow-Debounced Sensing**: Waits for a fresh sensor sample on claim and debounces brief downward shadows (`650ms`) while brightening immediately.
  - **Configurable Hover Tooltip & Global Shortcut** (`Super+Alt+B` by default) with OSD feedback.

---

## Requirements

- GNOME Shell **48, 49, 50, or 51**
- Built-in ambient light sensor exposed via `iio-sensor-proxy` (`net.hadess.SensorProxy`)

---

## Installation

### From GitHub Releases (Recommended)
1. Download `auto-brightness-sync@shakerbr.shell-extension.zip` from the [latest release](https://github.com/shakerbr/auto-brightness-sync/releases/latest).
2. Install and enable:
   ```bash
   gnome-extensions install --force auto-brightness-sync@shakerbr.shell-extension.zip
   ```
3. On Wayland, log out and back in once, then enable:
   ```bash
   gnome-extensions enable auto-brightness-sync@shakerbr
   ```

### From Source
```bash
git clone https://github.com/shakerbr/auto-brightness-sync.git
cd auto-brightness-sync
make install
```

Open preferences anytime:
```bash
gnome-extensions prefs auto-brightness-sync@shakerbr
```

---

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
