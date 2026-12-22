import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

const POWER_SCHEMA = 'org.gnome.settings-daemon.plugins.power';
const AMBIENT_KEY = 'ambient-enabled';
const SYNC_ENABLED_KEY = 'sync-slider-enabled';
const SENSOR_PROXY_NAME = 'net.hadess.SensorProxy';
const SENSOR_PROXY_PATH = '/net/hadess/SensorProxy';

const EPSILON = 0.002;
const LUX_DEADBAND = 0.025;
const MAX_LUX = 1000.0;
const FRAME_MS = 16;
const MIN_GLIDE_MS = 180;
const DEFAULT_TOOLTIP_DELAY_MS = 3000;
const ONESHOT_DURATION_MS = 3500;
const QS_RETRY_INTERVAL_MS = 500;
const QS_MAX_RETRIES = 12;

const AutoBrightnessTile = GObject.registerClass(
class AutoBrightnessTile extends QuickSettings.QuickToggle {
    constructor(gicon, onToggle) {
        super({
            title: 'Auto Brightness',
            iconName: 'display-brightness-symbolic',
            toggleMode: true,
        });

        this._icon.gicon = gicon;
        this._clickedId = this.connect('clicked', () => onToggle());
    }

    updateState({enabled, hasSensor, subtitle, gicon}) {
        this.reactive = hasSensor;
        this.checked = hasSensor && enabled;
        this.subtitle = !hasSensor ? 'No sensor' : subtitle;
        if (gicon && this._icon)
            this._icon.gicon = gicon;
    }

    destroy() {
        if (this._clickedId) {
            this.disconnect(this._clickedId);
            this._clickedId = null;
        }
        super.destroy();
    }
});

const AutoBrightnessTileIndicator = GObject.registerClass(
class AutoBrightnessTileIndicator extends QuickSettings.SystemIndicator {
    constructor(gicon, onToggle) {
        super();
        this._toggle = new AutoBrightnessTile(gicon, onToggle);
        this.quickSettingsItems.push(this._toggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this);
    }

    updateState(state) {
        this._toggle?.updateState(state);
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        this._toggle = null;
        super.destroy();
    }
});

export default class AutoBrightnessSyncExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._powerSettings = new Gio.Settings({schema_id: POWER_SCHEMA});
        this._manager = Main.brightnessManager;
        this._applyingAuto = false;
        this._lightClaimed = false;
        this._lastLuxTarget = -1.0;
        this._animTimeoutId = null;
        this._tooltipTimeoutId = null;
        this._manualReenableTimeoutId = null;
        this._oneShotTimeoutId = null;
        this._qsRetryTimeoutId = null;
        this._manualOverrideActive = false;
        this._hasAmbientLight = true;
        this._wasLocked = Main.sessionMode?.isLocked ?? false;
        this._sliderIconOverridden = false;
        this._sliderIconClickedId = null;
        this._sliderIconHoverId = null;
        this._tooltipAnchor = null;
        this._tileIndicator = null;

        this._gicon = Gio.icon_new_for_string(`${this.path}/icons/auto-brightness-symbolic.svg`);
        this._nativeGicon = Gio.icon_new_for_string(`${this.path}/icons/auto-brightness-native-symbolic.svg`);
        this._defaultBrightnessIcon = Gio.Icon.new_for_string('display-brightness-symbolic');

        if (this._manager) {
            this._userUpdateId = this._manager.connect('user-update', () => {
                if (this._applyingAuto)
                    return;

                this._stopAnimation();
                this._cancelOneShotTimer();

                if (this._isSyncActive()) {
                    this._manualOverrideActive = true;
                    this._settings.set_boolean(SYNC_ENABLED_KEY, false);
                    if (this._settings.get_boolean('reenable-after-manual'))
                        this._scheduleManualReenable();
                } else if (this._manualOverrideActive && this._settings.get_boolean('reenable-after-manual')) {
                    this._scheduleManualReenable();
                }
            });
        }

        this._ensurePanelControls(0);
        this._watchSensorProxy();
        this._watchWakeAndUnlock();
        this._registerKeybinding();

        // Watch GNOME's native Automatic Screen Brightness setting
        this._ambientChangedId = this._powerSettings.connect(
            `changed::${AMBIENT_KEY}`,
            () => {
                if (this._powerSettings.get_boolean(AMBIENT_KEY)) {
                    // User enabled GNOME Native -> ensure Sync Slider is OFF so they never conflict
                    this._manualOverrideActive = false;
                    this._cancelManualReenableTimer();
                    if (this._settings.get_boolean(SYNC_ENABLED_KEY))
                        this._settings.set_boolean(SYNC_ENABLED_KEY, false);
                } else {
                    this._cancelOneShotTimer();
                }
                this._syncAllControlStates();
            }
        );

        this._settingsChangedIds = [
            this._settings.connect(`changed::${SYNC_ENABLED_KEY}`, () => this._onSyncEnabledChanged()),
            this._settings.connect('changed::auto-brightness-mode', () => this._onModeSettingChanged()),
            this._settings.connect('changed::three-way-toggle', () => this._syncAllControlStates()),
            this._settings.connect('changed::panel-control-style', () => this._syncPanelControls()),
            this._settings.connect('changed::min-brightness', () => this._reapplyLastLuxTarget()),
            this._settings.connect('changed::max-brightness', () => this._reapplyLastLuxTarget()),
            this._settings.connect('changed::reenable-after-manual', () => {
                if (!this._settings.get_boolean('reenable-after-manual')) {
                    this._cancelManualReenableTimer();
                    this._syncAllControlStates();
                } else if (this._manualOverrideActive && !this._isSyncActive() && !this._isNativeActive()) {
                    this._scheduleManualReenable();
                }
            }),
            this._settings.connect('changed::reenable-delay-minutes', () => {
                if (this._manualReenableTimeoutId)
                    this._scheduleManualReenable();
            }),
        ];

        // Ensure clean initial state (Sync Slider never turns on GNOME Native)
        if (this._isSyncActive() && this._isNativeActive())
            this._powerSettings.set_boolean(AMBIENT_KEY, false);

        this._syncAllControlStates();
    }

    disable() {
        this._stopAnimation();
        this._cancelManualReenableTimer();
        this._cancelOneShotTimer();
        this._cancelQsRetryTimer();
        this._hideTooltip();
        this._unregisterKeybinding();
        this._unwatchWakeAndUnlock();
        this._releaseLightSensor();
        this._unwatchSensorProxy();

        if (this._settingsChangedIds && this._settings) {
            for (const id of this._settingsChangedIds)
                this._settings.disconnect(id);
            this._settingsChangedIds = null;
        }

        if (this._ambientChangedId && this._powerSettings) {
            this._powerSettings.disconnect(this._ambientChangedId);
            this._ambientChangedId = null;
        }

        if (this._userUpdateId && this._manager) {
            this._manager.disconnect(this._userUpdateId);
            this._userUpdateId = null;
        }

        this._removeQuickSettingsButton();
        this._restoreSliderLeftIcon();
        this._removeQuickSettingsTile();

        this._gicon = null;
        this._nativeGicon = null;
        this._defaultBrightnessIcon = null;
        this._settings = null;
        this._powerSettings = null;
        this._manager = null;
        this._applyingAuto = false;
        this._manualOverrideActive = false;
        this._lastLuxTarget = -1.0;
    }

    // -------------------------------------------------------------------------
    // Independent Mode State (Sync Slider vs GNOME Native)
    // -------------------------------------------------------------------------

    _isSyncActive() {
        return this._settings?.get_boolean(SYNC_ENABLED_KEY) ?? false;
    }

    _isNativeActive() {
        return this._powerSettings?.get_boolean(AMBIENT_KEY) ?? false;
    }

    _isConfiguredSyncMode() {
        return (this._settings?.get_string('auto-brightness-mode') ?? 'sync-slider') !== 'gnome-native';
    }

    _onSyncEnabledChanged() {
        const active = this._isSyncActive();
        if (active) {
            this._manualOverrideActive = false;
            this._cancelManualReenableTimer();
            // Keep GNOME's native Automatic Screen Brightness OFF
            if (this._isNativeActive())
                this._powerSettings.set_boolean(AMBIENT_KEY, false);
            this._claimLightSensor();
            this._readAndApplyCurrentLight({force: true});
        } else {
            this._stopAnimation();
            this._cancelOneShotTimer();
            this._releaseLightSensor();
        }
        this._syncAllControlStates();
    }

    _onModeSettingChanged() {
        // If user switches Control Target in Preferences while auto is already active, migrate cleanly
        if (this._settings.get_boolean('three-way-toggle')) {
            this._syncAllControlStates();
            return;
        }

        if (this._isConfiguredSyncMode() && this._isNativeActive()) {
            this._powerSettings.set_boolean(AMBIENT_KEY, false);
            this._settings.set_boolean(SYNC_ENABLED_KEY, true);
        } else if (!this._isConfiguredSyncMode() && this._isSyncActive()) {
            this._settings.set_boolean(SYNC_ENABLED_KEY, false);
            this._powerSettings.set_boolean(AMBIENT_KEY, true);
        } else {
            this._syncAllControlStates();
        }
    }

    _toggleAutoBrightnessExplicitly() {
        if (!this._powerSettings || !this._settings)
            return;

        this._hideTooltip();
        this._manualOverrideActive = false;
        this._cancelManualReenableTimer();
        this._cancelOneShotTimer();

        const syncOn = this._isSyncActive();
        const nativeOn = this._isNativeActive();
        const threeWay = this._settings.get_boolean('three-way-toggle');

        if (!threeWay) {
            if (this._isConfiguredSyncMode()) {
                // Toggle Sync Slider only; GNOME Settings stays OFF
                if (nativeOn)
                    this._powerSettings.set_boolean(AMBIENT_KEY, false);
                this._settings.set_boolean(SYNC_ENABLED_KEY, !syncOn);
            } else {
                // Toggle GNOME Native only; Sync Slider stays OFF
                if (syncOn)
                    this._settings.set_boolean(SYNC_ENABLED_KEY, false);
                this._powerSettings.set_boolean(AMBIENT_KEY, !nativeOn);
            }
            return;
        }

        // 3-Way Cycle: OFF -> Sync Slider -> GNOME Native -> OFF
        if (!syncOn && !nativeOn) {
            this._settings.set_boolean(SYNC_ENABLED_KEY, true);
        } else if (syncOn) {
            this._settings.set_boolean(SYNC_ENABLED_KEY, false);
            this._powerSettings.set_boolean(AMBIENT_KEY, true);
        } else {
            this._powerSettings.set_boolean(AMBIENT_KEY, false);
        }
    }

    // -------------------------------------------------------------------------
    // Direct SensorProxy Lux -> Perceptual Brightness + Gap-Proportional Glide
    // -------------------------------------------------------------------------

    _luxToNormalizedBrightness(level, unit) {
        if (typeof level !== 'number' || Number.isNaN(level))
            return -1.0;

        if (unit === 'vendor')
            return Math.clamp(level / 100.0, 0.0, 1.0);

        // Weber-Fechner logarithmic perceptual curve for lux (0 -> 0%, 65 -> ~60%, 1000+ -> 100%)
        const clampedLux = Math.max(0.0, level);
        return Math.clamp(Math.log10(clampedLux + 1.0) / Math.log10(MAX_LUX + 1.0), 0.0, 1.0);
    }

    _readAndApplyCurrentLight({force = false} = {}) {
        if (!this._sensorProxy || !this._isSyncActive() || !this._hasAmbientLight)
            return;

        const levelProp = this._sensorProxy.get_cached_property('LightLevel');
        if (!levelProp)
            return;

        const level = levelProp.unpack();
        const unitProp = this._sensorProxy.get_cached_property('LightLevelUnit');
        const unit = unitProp ? unitProp.unpack() : 'lux';

        const normalized = this._luxToNormalizedBrightness(level, unit);
        if (normalized < 0.0)
            return;

        if (!force && this._lastLuxTarget >= 0.0 && Math.abs(normalized - this._lastLuxTarget) < LUX_DEADBAND)
            return;

        this._lastLuxTarget = normalized;
        this._applyAutoBrightness(normalized);
    }

    _reapplyLastLuxTarget() {
        if (this._isSyncActive() && this._lastLuxTarget >= 0.0)
            this._applyAutoBrightness(this._lastLuxTarget);
    }

    _clampWithGuardrails(rawTarget) {
        const minPct = this._settings?.get_int('min-brightness') ?? 0;
        const maxPct = this._settings?.get_int('max-brightness') ?? 100;
        const lo = Math.clamp(minPct / 100.0, 0.0, 1.0);
        const hi = Math.clamp(Math.max(minPct, maxPct) / 100.0, 0.0, 1.0);
        return Math.clamp(rawTarget, lo, hi);
    }

    _getTargetScale() {
        const manager = this._manager;
        if (!manager)
            return {scale: null, isGlobal: true};

        const internalOnly = this._settings?.get_boolean('internal-panel-only') ?? true;
        const scales = manager.scales ?? [];

        if (internalOnly && scales.length > 1) {
            const builtinScale = scales.find(s => this._isBuiltinScale(s));
            if (builtinScale)
                return {scale: builtinScale, isGlobal: false};
        }

        return {scale: manager.globalScale, isGlobal: true};
    }

    _isBuiltinScale(scale) {
        const logicalMonitor = scale?.monitor;
        const monitors = logicalMonitor?.get_monitors?.() ?? [];
        for (const m of monitors) {
            if (typeof m.is_builtin === 'function' && m.is_builtin())
                return true;
            const connector = m.get_connector?.() ?? '';
            if (/^(eDP|LVDS|DSI)/i.test(connector))
                return true;
        }
        return false;
    }

    _setScaleValueSilently(scale, isGlobal, value) {
        const manager = this._manager;
        if (!manager || !scale)
            return;

        this._applyingAuto = true;
        try {
            manager._inhibitUpdates = true;
            scale.value = Math.clamp(value, 0.0, 1.0);
            if (isGlobal)
                manager._globalScaleChanged = true;
            else
                scale._scaleChanged = true;
            manager._inhibitUpdates = false;
            manager._sync({showOSD: false});
        } finally {
            manager._inhibitUpdates = false;
            this._applyingAuto = false;
        }
    }

    _applyAutoBrightness(rawTarget, {immediate = false} = {}) {
        const {scale, isGlobal} = this._getTargetScale();
        if (!scale)
            return;

        const target = this._clampWithGuardrails(rawTarget);
        const start = scale.value;
        const gap = Math.abs(target - start);

        this._stopAnimation();

        if (gap < EPSILON)
            return;

        const smooth = !immediate && (this._settings?.get_boolean('smooth-transition') ?? true);
        const fullRangeMs = this._settings?.get_int('transition-duration') ?? 4000;

        if (!smooth || fullRangeMs <= FRAME_MS) {
            this._setScaleValueSilently(scale, isGlobal, target);
            return;
        }

        const effectiveDurationMs = Math.max(MIN_GLIDE_MS, Math.round(fullRangeMs * gap));
        const startTimeUs = GLib.get_monotonic_time();
        const durationUs = effectiveDurationMs * 1000;

        this._animTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_MS, () => {
            if (!this._manager || !this._isSyncActive()) {
                this._animTimeoutId = null;
                return GLib.SOURCE_REMOVE;
            }

            const elapsedUs = GLib.get_monotonic_time() - startTimeUs;
            const t = Math.min(1.0, elapsedUs / durationUs);
            const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
            const nextVal = start + (target - start) * eased;

            this._setScaleValueSilently(scale, isGlobal, nextVal);

            if (t >= 1.0) {
                this._animTimeoutId = null;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopAnimation() {
        if (this._animTimeoutId) {
            GLib.source_remove(this._animTimeoutId);
            this._animTimeoutId = null;
        }
    }

    // -------------------------------------------------------------------------
    // Manual Override Re-enable Timer & One-Shot Wake Calibration
    // -------------------------------------------------------------------------

    _scheduleManualReenable() {
        this._cancelManualReenableTimer();
        const minutes = Math.max(1, this._settings?.get_int('reenable-delay-minutes') ?? 15);
        this._manualReenableTimeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            minutes * 60,
            () => {
                this._manualReenableTimeoutId = null;
                this._manualOverrideActive = false;
                if (this._hasAmbientLight && this._settings && !this._isSyncActive() && !this._isNativeActive())
                    this._settings.set_boolean(SYNC_ENABLED_KEY, true);
                this._syncAllControlStates();
                return GLib.SOURCE_REMOVE;
            }
        );
        this._syncAllControlStates();
    }

    _cancelManualReenableTimer() {
        if (this._manualReenableTimeoutId) {
            GLib.source_remove(this._manualReenableTimeoutId);
            this._manualReenableTimeoutId = null;
        }
    }

    _applySessionEventMode(mode) {
        if (!this._hasAmbientLight || !this._powerSettings || !this._settings)
            return;

        const useSync = this._settings.get_boolean('three-way-toggle') || this._isConfiguredSyncMode();

        if (mode === 'on') {
            this._cancelOneShotTimer();
            if (useSync) {
                if (!this._isSyncActive())
                    this._settings.set_boolean(SYNC_ENABLED_KEY, true);
            } else if (!this._isNativeActive()) {
                this._powerSettings.set_boolean(AMBIENT_KEY, true);
            }
        } else if (mode === 'oneshot') {
            if (this._isSyncActive() || this._isNativeActive())
                return;

            this._cancelOneShotTimer();
            if (useSync)
                this._settings.set_boolean(SYNC_ENABLED_KEY, true);
            else
                this._powerSettings.set_boolean(AMBIENT_KEY, true);

            const glideMs = (useSync && this._settings.get_boolean('smooth-transition'))
                ? (this._settings.get_int('transition-duration') ?? 4000)
                : 0;
            const settleMs = Math.max(ONESHOT_DURATION_MS, Math.min(glideMs + 1000, 11000));

            this._oneShotTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, settleMs, () => {
                this._oneShotTimeoutId = null;
                if (useSync && this._isSyncActive())
                    this._settings.set_boolean(SYNC_ENABLED_KEY, false);
                else if (!useSync && this._isNativeActive())
                    this._powerSettings.set_boolean(AMBIENT_KEY, false);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _cancelOneShotTimer() {
        if (this._oneShotTimeoutId) {
            GLib.source_remove(this._oneShotTimeoutId);
            this._oneShotTimeoutId = null;
        }
    }

    // -------------------------------------------------------------------------
    // Mutually Exclusive Quick Settings Control Styles
    // -------------------------------------------------------------------------

    _getBrightnessItem() {
        return Main.panel?.statusArea?.quickSettings?._brightness?.quickSettingsItems?.[0] ?? null;
    }

    _ensurePanelControls(attempt) {
        const style = this._settings?.get_string('panel-control-style') ?? 'slider-right';
        if (style === 'qs-tile' || this._getBrightnessItem()) {
            this._syncPanelControls();
            return;
        }

        if (attempt >= QS_MAX_RETRIES)
            return;

        this._qsRetryTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, QS_RETRY_INTERVAL_MS, () => {
            this._qsRetryTimeoutId = null;
            this._ensurePanelControls(attempt + 1);
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelQsRetryTimer() {
        if (this._qsRetryTimeoutId) {
            GLib.source_remove(this._qsRetryTimeoutId);
            this._qsRetryTimeoutId = null;
        }
    }

    _syncPanelControls() {
        if (!this._settings)
            return;

        const style = this._settings.get_string('panel-control-style') ?? 'slider-right';

        if (style === 'slider-right')
            this._addQuickSettingsButton();
        else
            this._removeQuickSettingsButton();

        if (style === 'slider-left' && this._hasAmbientLight)
            this._overrideSliderLeftIcon();
        else
            this._restoreSliderLeftIcon();

        if (style === 'qs-tile')
            this._addQuickSettingsTile();
        else
            this._removeQuickSettingsTile();

        this._syncAllControlStates();
    }

    _addQuickSettingsButton() {
        if (this._toggleButton)
            return;

        const brightnessItem = this._getBrightnessItem();
        const box = brightnessItem?.get_child();
        if (!box)
            return;

        const icon = new St.Icon({
            gicon: this._gicon,
            icon_size: 16,
        });

        this._toggleButton = new St.Button({
            child: icon,
            style_class: 'icon-button flat auto-brightness-toggle',
            toggle_mode: true,
            can_focus: true,
            x_expand: false,
            y_expand: true,
            visible: this._hasAmbientLight,
        });

        this._buttonClickedId = this._toggleButton.connect('clicked', () => {
            this._toggleAutoBrightnessExplicitly();
        });

        this._buttonHoverId = this._toggleButton.connect('notify::hover', () => {
            if (this._toggleButton.hover && this._settings?.get_boolean('show-tooltip'))
                this._scheduleTooltip(this._toggleButton);
            else
                this._hideTooltip();
        });

        this._connectQsMenuHideTooltip();

        const menuButton = brightnessItem._menuButton;
        if (menuButton && menuButton.get_parent() === box)
            box.insert_child_below(this._toggleButton, menuButton);
        else
            box.add_child(this._toggleButton);
    }

    _removeQuickSettingsButton() {
        this._hideTooltip();

        const qsMenu = Main.panel?.statusArea?.quickSettings?.menu;
        if (this._qsMenuOpenId && qsMenu) {
            qsMenu.disconnect(this._qsMenuOpenId);
            this._qsMenuOpenId = null;
        }

        if (!this._toggleButton)
            return;

        if (this._buttonClickedId) {
            this._toggleButton.disconnect(this._buttonClickedId);
            this._buttonClickedId = null;
        }

        if (this._buttonHoverId) {
            this._toggleButton.disconnect(this._buttonHoverId);
            this._buttonHoverId = null;
        }

        this._toggleButton.destroy();
        this._toggleButton = null;
    }

    _overrideSliderLeftIcon() {
        const brightnessItem = this._getBrightnessItem();
        if (!brightnessItem || this._sliderIconOverridden)
            return;

        this._sliderIconOverridden = true;
        brightnessItem.iconReactive = true;
        brightnessItem.iconLabel = 'Toggle Automatic Brightness';
        this._sliderIconClickedId = brightnessItem.connect('icon-clicked', () => {
            this._toggleAutoBrightnessExplicitly();
        });

        const iconBtn = brightnessItem._iconButton;
        if (iconBtn) {
            this._sliderIconHoverId = iconBtn.connect('notify::hover', () => {
                if (iconBtn.hover && this._settings?.get_boolean('show-tooltip'))
                    this._scheduleTooltip(iconBtn);
                else
                    this._hideTooltip();
            });
            this._connectQsMenuHideTooltip();
        }
    }

    _restoreSliderLeftIcon() {
        if (!this._sliderIconOverridden)
            return;

        this._hideTooltip();

        const brightnessItem = this._getBrightnessItem();
        if (brightnessItem) {
            if (this._sliderIconClickedId) {
                brightnessItem.disconnect(this._sliderIconClickedId);
                this._sliderIconClickedId = null;
            }
            const iconBtn = brightnessItem._iconButton;
            if (iconBtn && this._sliderIconHoverId) {
                iconBtn.disconnect(this._sliderIconHoverId);
                this._sliderIconHoverId = null;
            }
            brightnessItem.iconReactive = false;
            if (brightnessItem._icon && this._defaultBrightnessIcon)
                brightnessItem._icon.gicon = this._defaultBrightnessIcon;
        }

        this._sliderIconOverridden = false;
        this._sliderIconClickedId = null;
        this._sliderIconHoverId = null;
    }

    _connectQsMenuHideTooltip() {
        const qsMenu = Main.panel?.statusArea?.quickSettings?.menu;
        if (qsMenu && !this._qsMenuOpenId) {
            this._qsMenuOpenId = qsMenu.connect('open-state-changed', (_m, isOpen) => {
                if (!isOpen)
                    this._hideTooltip();
            });
        }
    }

    _addQuickSettingsTile() {
        if (this._tileIndicator)
            return;
        if (!Main.panel?.statusArea?.quickSettings)
            return;

        this._tileIndicator = new AutoBrightnessTileIndicator(
            this._gicon,
            () => this._toggleAutoBrightnessExplicitly()
        );
    }

    _removeQuickSettingsTile() {
        if (!this._tileIndicator)
            return;
        this._tileIndicator.destroy();
        this._tileIndicator = null;
    }

    _getDisplayState() {
        const syncOn = this._isSyncActive();
        const nativeOn = this._isNativeActive();
        const threeWay = this._settings?.get_boolean('three-way-toggle') ?? false;
        const isSyncConfigured = this._isConfiguredSyncMode();

        // In 2-way mode, the toggle strictly reflects only its configured target
        const activeSync = threeWay ? syncOn : (isSyncConfigured && syncOn);
        const activeNative = threeWay ? nativeOn : (!isSyncConfigured && nativeOn);
        const displayOn = activeSync || activeNative;
        const isNativeVisual = activeNative && (threeWay || !isSyncConfigured);

        return {activeSync, activeNative, displayOn, isNativeVisual, threeWay};
    }

    _getStatusLabel() {
        const {activeSync, activeNative, threeWay} = this._getDisplayState();

        if (activeSync)
            return threeWay ? 'Auto Brightness: Sync Slider' : 'Auto Brightness: On';
        if (activeNative)
            return threeWay ? 'Auto Brightness: GNOME Native' : 'Auto Brightness: On';
        if (this._manualReenableTimeoutId) {
            const mins = this._settings?.get_int('reenable-delay-minutes') ?? 15;
            return `Auto Brightness: Paused (${mins}m)`;
        }
        return 'Auto Brightness: Off';
    }

    _syncAllControlStates() {
        if (!this._powerSettings || !this._settings)
            return;

        const {activeSync, displayOn, isNativeVisual, threeWay} = this._getDisplayState();
        const label = this._getStatusLabel();

        if (this._toggleButton) {
            this._toggleButton.checked = displayOn;
            this._toggleButton.visible = this._hasAmbientLight;

            const btnIcon = this._toggleButton.get_child();
            if (btnIcon)
                btnIcon.gicon = isNativeVisual ? this._nativeGicon : this._gicon;

            this._toggleButton.remove_style_class_name('auto-brightness-on');
            this._toggleButton.remove_style_class_name('auto-brightness-native');
            if (isNativeVisual && threeWay)
                this._toggleButton.add_style_class_name('auto-brightness-native');
            else if (displayOn)
                this._toggleButton.add_style_class_name('auto-brightness-on');

            this._toggleButton.accessible_name = label;
        }

        if (this._tooltip)
            this._tooltip.text = label;

        if (this._sliderIconOverridden) {
            const brightnessItem = this._getBrightnessItem();
            if (brightnessItem?._icon) {
                if (!displayOn)
                    brightnessItem._icon.gicon = this._defaultBrightnessIcon;
                else
                    brightnessItem._icon.gicon = isNativeVisual ? this._nativeGicon : this._gicon;
                brightnessItem.iconLabel = label;
            }
        }

        if (this._tileIndicator) {
            let subtitle = null;
            if (displayOn && threeWay)
                subtitle = activeSync ? 'Sync Slider' : 'GNOME Native';
            else if (!displayOn && this._manualReenableTimeoutId)
                subtitle = `Paused (${this._settings.get_int('reenable-delay-minutes') ?? 15}m)`;

            const tileIcon = !displayOn
                ? this._defaultBrightnessIcon
                : (isNativeVisual ? this._nativeGicon : this._gicon);

            this._tileIndicator.updateState({
                enabled: displayOn,
                hasSensor: this._hasAmbientLight,
                subtitle,
                gicon: tileIcon,
            });
        }
    }

    // -------------------------------------------------------------------------
    // Top-Layer Hover Tooltip
    // -------------------------------------------------------------------------

    _scheduleTooltip(anchor) {
        this._cancelTooltipTimer();
        this._tooltipAnchor = anchor;
        const delayMs = this._settings?.get_int('tooltip-delay-ms') ?? DEFAULT_TOOLTIP_DELAY_MS;
        if (delayMs <= 0) {
            this._showTooltip(anchor);
            return;
        }
        this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._tooltipTimeoutId = null;
            if (this._tooltipAnchor?.hover)
                this._showTooltip(this._tooltipAnchor);
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelTooltipTimer() {
        if (this._tooltipTimeoutId) {
            GLib.source_remove(this._tooltipTimeoutId);
            this._tooltipTimeoutId = null;
        }
    }

    _showTooltip(anchor) {
        if (!anchor || !anchor.mapped)
            return;

        this._hideTooltip();

        this._tooltip = new St.Label({
            style_class: 'auto-brightness-tooltip',
            text: this._getStatusLabel(),
            opacity: 0,
        });

        Main.uiGroup.add_child(this._tooltip);
        Main.uiGroup.set_child_above_sibling(this._tooltip, null);

        const [bx, by] = anchor.get_transformed_position();
        const [bw, bh] = anchor.get_transformed_size();
        const [, tw] = this._tooltip.get_preferred_width(-1);
        const [, th] = this._tooltip.get_preferred_height(-1);

        const monitor = Main.layoutManager.findMonitorForActor(anchor)
            ?? Main.layoutManager.primaryMonitor;

        let x = Math.round(bx + bw / 2 - tw / 2);
        let y = Math.round(by - th - 8);

        if (monitor) {
            x = Math.clamp(x, monitor.x + 8, monitor.x + monitor.width - tw - 8);
            if (y < monitor.y + 8)
                y = Math.round(by + bh + 8);
        }

        this._tooltip.set_position(x, y);
        this._tooltip.ease({
            opacity: 255,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _hideTooltip() {
        this._cancelTooltipTimer();
        this._tooltipAnchor = null;
        if (this._tooltip) {
            this._tooltip.destroy();
            this._tooltip = null;
        }
    }

    // -------------------------------------------------------------------------
    // SensorProxy Watch, ClaimLight / ReleaseLight & Live Lux Handling
    // -------------------------------------------------------------------------

    _watchSensorProxy() {
        this._sensorCancellable = new Gio.Cancellable();
        const proxy = new Gio.DBusProxy({
            g_bus_type: Gio.BusType.SYSTEM,
            g_name: SENSOR_PROXY_NAME,
            g_object_path: SENSOR_PROXY_PATH,
            g_interface_name: SENSOR_PROXY_NAME,
            g_flags: Gio.DBusProxyFlags.DO_NOT_AUTO_START,
        });

        proxy.init_async(GLib.PRIORITY_DEFAULT, this._sensorCancellable, (_p, res) => {
            try {
                proxy.init_finish(res);
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`[AutoBrightnessSync] SensorProxy watch failed: ${e.message}`);
                return;
            }

            this._sensorProxy = proxy;
            this._sensorOwnerId = proxy.connect('notify::g-name-owner', () => this._syncSensorPresence());
            this._sensorPropsId = proxy.connect('g-properties-changed', (_p2, changed) => {
                const keys = Object.keys(changed.deepUnpack());
                if (keys.includes('HasAmbientLight'))
                    this._syncSensorPresence();
                if (keys.includes('LightLevel'))
                    this._readAndApplyCurrentLight();
            });
            this._syncSensorPresence();
        });
    }

    _claimLightSensor() {
        if (!this._sensorProxy || !this._hasAmbientLight || this._lightClaimed)
            return;

        this._lightClaimed = true;
        this._sensorProxy.call(
            'ClaimLight',
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            null,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                    this._readAndApplyCurrentLight({force: true});
                } catch {
                    this._lightClaimed = false;
                }
            }
        );
    }

    _releaseLightSensor() {
        if (!this._sensorProxy || !this._lightClaimed)
            return;

        this._lightClaimed = false;
        this._sensorProxy.call(
            'ReleaseLight',
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            null,
            (proxy, res) => {
                try {
                    proxy.call_finish(res);
                } catch {
                    // Ignore release failure on shutdown
                }
            }
        );
    }

    _syncSensorPresence() {
        if (!this._sensorProxy)
            return;

        const hasOwner = this._sensorProxy.g_name_owner !== null;
        const prop = this._sensorProxy.get_cached_property('HasAmbientLight');
        this._hasAmbientLight = hasOwner && prop?.unpack() === true;

        if (this._hasAmbientLight && this._isSyncActive())
            this._claimLightSensor();
        else if (!this._hasAmbientLight)
            this._lightClaimed = false;

        this._syncPanelControls();
    }

    _unwatchSensorProxy() {
        this._sensorCancellable?.cancel();
        this._sensorCancellable = null;

        if (this._sensorProxy) {
            if (this._sensorOwnerId)
                this._sensorProxy.disconnect(this._sensorOwnerId);
            if (this._sensorPropsId)
                this._sensorProxy.disconnect(this._sensorPropsId);
            this._sensorOwnerId = null;
            this._sensorPropsId = null;
            this._sensorProxy = null;
        }
    }

    // -------------------------------------------------------------------------
    // Wake from Suspend & Screen Unlock (Off / One-Shot / Turn On)
    // -------------------------------------------------------------------------

    _watchWakeAndUnlock() {
        this._sleepSubId = Gio.DBus.system.signal_subscribe(
            'org.freedesktop.login1',
            'org.freedesktop.login1.Manager',
            'PrepareForSleep',
            '/org/freedesktop/login1',
            null,
            Gio.DBusSignalFlags.NONE,
            (_conn, _sender, _path, _iface, _signal, params) => {
                try {
                    const [starting] = params.deepUnpack();
                    if (!starting)
                        this._applySessionEventMode(this._settings?.get_string('wake-mode') ?? 'on');
                } catch {
                    // Ignore
                }
            }
        );

        this._sessionModeId = Main.sessionMode.connect('updated', () => {
            const isLocked = Main.sessionMode.isLocked;
            if (this._wasLocked && !isLocked)
                this._applySessionEventMode(this._settings?.get_string('unlock-mode') ?? 'off');
            this._wasLocked = isLocked;
        });
    }

    _unwatchWakeAndUnlock() {
        if (this._sleepSubId) {
            Gio.DBus.system.signal_unsubscribe(this._sleepSubId);
            this._sleepSubId = null;
        }
        if (this._sessionModeId) {
            Main.sessionMode.disconnect(this._sessionModeId);
            this._sessionModeId = null;
        }
    }

    // -------------------------------------------------------------------------
    // Global Shortcut & OSD Feedback
    // -------------------------------------------------------------------------

    _registerKeybinding() {
        Main.wm.addKeybinding(
            'toggle-auto-brightness',
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.ALL,
            () => {
                if (!this._powerSettings)
                    return;

                this._toggleAutoBrightnessExplicitly();

                if (this._settings?.get_boolean('show-osd')) {
                    const label = this._getStatusLabel();
                    const icon = this._isNativeActive() ? this._nativeGicon : this._gicon;
                    if (typeof Main.osdWindowManager.showAll === 'function')
                        Main.osdWindowManager.showAll(icon, label);
                    else
                        Main.osdWindowManager.show(-1, icon, label);
                }
            }
        );
    }

    _unregisterKeybinding() {
        Main.wm.removeKeybinding('toggle-auto-brightness');
    }
}
