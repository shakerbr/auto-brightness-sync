import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const BRIGHTNESS_KEYS = [
    'auto-brightness-mode',
    'three-way-toggle',
    'min-brightness',
    'max-brightness',
    'smooth-transition',
    'transition-duration',
    'internal-panel-only',
];

const AUTOMATION_KEYS = [
    'panel-control-style',
    'reenable-after-manual',
    'reenable-delay-minutes',
    'wake-mode',
    'unlock-mode',
    'show-tooltip',
    'tooltip-delay-ms',
    'show-osd',
    'toggle-auto-brightness',
];

const PREFS_CSS = `
.abs-icon-white {
    color: #ffffff;
}
`;

function getAccentRGBA() {
    try {
        const sm = Adw.StyleManager.get_default();
        if (typeof sm.get_accent_color_rgba === 'function')
            return sm.get_accent_color_rgba();
    } catch {
        // Fallback below
    }
    return new Gdk.RGBA({red: 0.21, green: 0.52, blue: 0.89, alpha: 1.0});
}

function roundedRect(cr, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - rad, y + rad, rad, -Math.PI / 2, 0);
    cr.arc(x + w - rad, y + h - rad, rad, 0, Math.PI / 2);
    cr.arc(x + rad, y + h - rad, rad, Math.PI / 2, Math.PI);
    cr.arc(x + rad, y + rad, rad, Math.PI, (3 * Math.PI) / 2);
    cr.closePath();
}

/**
 * Custom GTK4 dual-thumb range slider for Min–Max brightness selection.
 */
const DualRangeSlider = GObject.registerClass({
    Signals: {
        'range-changed': {param_types: [GObject.TYPE_INT, GObject.TYPE_INT]},
    },
}, class DualRangeSlider extends Gtk.DrawingArea {
    constructor({minValue = 0, maxValue = 100, step = 1, minGap = 5} = {}) {
        super({hexpand: true, height_request: 34, can_focus: true});

        this._min = minValue;
        this._max = maxValue;
        this._step = step;
        this._minGap = minGap;
        this._activeThumb = null;
        this._hoverThumb = null;
        this._dragStartX = 0;

        this.set_draw_func((_a, cr, w, h) => this._draw(cr, w, h));

        const motion = new Gtk.EventControllerMotion();
        motion.connect('motion', (_c, x) => {
            const thumb = this._hitTestThumb(x, this.get_width());
            if (thumb !== this._hoverThumb) {
                this._hoverThumb = thumb;
                this.queue_draw();
            }
        });
        motion.connect('leave', () => {
            if (this._hoverThumb !== null) {
                this._hoverThumb = null;
                this.queue_draw();
            }
        });
        this.add_controller(motion);

        const drag = new Gtk.GestureDrag();
        drag.connect('drag-begin', (_g, startX) => {
            this._dragStartX = startX;
            const w = this.get_width();
            this._activeThumb = this._pickThumb(startX, w);
            this._updateFromX(startX, w);
            this.queue_draw();
        });
        drag.connect('drag-update', (_g, offsetX) => {
            if (this._activeThumb)
                this._updateFromX(this._dragStartX + offsetX, this.get_width());
        });
        drag.connect('drag-end', () => {
            this._activeThumb = null;
            this.queue_draw();
        });
        this.add_controller(drag);
    }

    setRange(minVal, maxVal) {
        if (this._min === minVal && this._max === maxVal)
            return;
        this._min = minVal;
        this._max = maxVal;
        this.queue_draw();
    }

    _trackMetrics(w) {
        const pad = 12;
        return {pad, trackW: Math.max(1, w - pad * 2)};
    }

    _valueToX(val, w) {
        const {pad, trackW} = this._trackMetrics(w);
        return pad + (val / 100) * trackW;
    }

    _xToValue(x, w) {
        const {pad, trackW} = this._trackMetrics(w);
        const raw = Math.max(0, Math.min(100, ((x - pad) / trackW) * 100));
        return Math.round(raw / this._step) * this._step;
    }

    _hitTestThumb(x, w) {
        const dMin = Math.abs(x - this._valueToX(this._min, w));
        const dMax = Math.abs(x - this._valueToX(this._max, w));
        if (dMin <= 16 && dMin <= dMax)
            return 'min';
        if (dMax <= 16)
            return 'max';
        return null;
    }

    _pickThumb(x, w) {
        const minX = this._valueToX(this._min, w);
        const dMin = Math.abs(x - minX);
        const dMax = Math.abs(x - this._valueToX(this._max, w));
        if (dMin < dMax)
            return 'min';
        if (dMax < dMin)
            return 'max';
        return x < minX ? 'min' : 'max';
    }

    _updateFromX(x, w) {
        const snapped = this._xToValue(x, w);
        let nextMin = this._min;
        let nextMax = this._max;

        if (this._activeThumb === 'min')
            nextMin = Math.max(0, Math.min(snapped, this._max - this._minGap));
        else if (this._activeThumb === 'max')
            nextMax = Math.min(100, Math.max(snapped, this._min + this._minGap));

        if (nextMin !== this._min || nextMax !== this._max) {
            this._min = nextMin;
            this._max = nextMax;
            this.queue_draw();
            this.emit('range-changed', this._min, this._max);
        }
    }

    _draw(cr, w, h) {
        const {pad, trackW} = this._trackMetrics(w);
        const cy = h / 2;
        const trackH = 5;
        const r = trackH / 2;
        const minX = this._valueToX(this._min, w);
        const maxX = this._valueToX(this._max, w);
        const accent = getAccentRGBA();
        const isDark = Adw.StyleManager.get_default().dark;

        roundedRect(cr, pad, cy - r, trackW, trackH, r);
        cr.setSourceRGBA(isDark ? 1 : 0, isDark ? 1 : 0, isDark ? 1 : 0, isDark ? 0.16 : 0.14);
        cr.fill();

        roundedRect(cr, minX, cy - r, Math.max(trackH, maxX - minX), trackH, r);
        cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1.0);
        cr.fill();

        this._drawThumb(cr, minX, cy, this._activeThumb === 'min', this._hoverThumb === 'min', accent, isDark);
        this._drawThumb(cr, maxX, cy, this._activeThumb === 'max', this._hoverThumb === 'max', accent, isDark);
    }

    _drawThumb(cr, cx, cy, isActive, isHover, accent, isDark) {
        const radius = isActive ? 9.5 : (isHover ? 9 : 8);

        if (isActive || isHover) {
            cr.arc(cx, cy, radius + 4, 0, Math.PI * 2);
            cr.setSourceRGBA(accent.red, accent.green, accent.blue, isActive ? 0.28 : 0.16);
            cr.fill();
        }

        cr.arc(cx, cy + 1, radius + 0.5, 0, Math.PI * 2);
        cr.setSourceRGBA(0, 0, 0, isDark ? 0.35 : 0.18);
        cr.fill();

        cr.arc(cx, cy, radius, 0, Math.PI * 2);
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.fill();

        cr.arc(cx, cy, radius, 0, Math.PI * 2);
        cr.setLineWidth(1);
        cr.setSourceRGBA(0, 0, 0, isDark ? 0.25 : 0.16);
        cr.stroke();
    }
});

/**
 * Live animated brightness slider preview using a real symbolic sun icon + % readout.
 */
const GlidePreviewWidget = GObject.registerClass(
class GlidePreviewWidget extends Gtk.Box {
    constructor() {
        super({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 10,
            valign: Gtk.Align.CENTER,
        });

        this._pos = 0.15;
        this._animId = null;

        this._sunIcon = new Gtk.Image({
            icon_name: 'display-brightness-symbolic',
            pixel_size: 16,
            valign: Gtk.Align.CENTER,
        });

        this._drawing = new Gtk.DrawingArea({
            hexpand: true,
            height_request: 26,
            valign: Gtk.Align.CENTER,
        });
        this._drawing.set_draw_func((_a, cr, w, h) => this._draw(cr, w, h));

        this._pctLabel = new Gtk.Label({
            label: '15%',
            width_chars: 4,
            xalign: 1.0,
            css_classes: ['caption', 'numeric', 'dim-label'],
            valign: Gtk.Align.CENTER,
        });

        this.append(this._sunIcon);
        this.append(this._drawing);
        this.append(this._pctLabel);

        this.connect('destroy', () => this.stop());
    }

    play(fullRangeMs, smooth) {
        this.stop();
        const start = this._pos;
        const end = start < 0.5 ? 0.85 : 0.15;
        const gap = Math.abs(end - start);
        const durMs = smooth ? Math.max(180, Math.round(fullRangeMs * gap)) : 0;

        if (durMs <= 16) {
            this._pos = end;
            this._pctLabel.label = `${Math.round(this._pos * 100)}%`;
            this._drawing.queue_draw();
            return;
        }

        const startUs = GLib.get_monotonic_time();
        const durUs = durMs * 1000;

        this._animId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const t = Math.min(1.0, (GLib.get_monotonic_time() - startUs) / durUs);
            const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
            this._pos = start + (end - start) * eased;
            this._pctLabel.label = `${Math.round(this._pos * 100)}%`;
            this._drawing.queue_draw();
            if (t >= 1.0) {
                this._animId = null;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop() {
        if (this._animId) {
            GLib.source_remove(this._animId);
            this._animId = null;
        }
    }

    _draw(cr, w, h) {
        const pad = 8;
        const trackW = Math.max(1, w - pad * 2);
        const cy = h / 2;
        const knobX = pad + this._pos * trackW;
        const accent = getAccentRGBA();
        const isDark = Adw.StyleManager.get_default().dark;

        roundedRect(cr, pad, cy - 2.5, trackW, 5, 2.5);
        cr.setSourceRGBA(isDark ? 1 : 0, isDark ? 1 : 0, isDark ? 1 : 0, 0.16);
        cr.fill();

        roundedRect(cr, pad, cy - 2.5, Math.max(5, knobX - pad), 5, 2.5);
        cr.setSourceRGBA(accent.red, accent.green, accent.blue, 0.95);
        cr.fill();

        cr.arc(knobX, cy, 7, 0, Math.PI * 2);
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.fill();

        cr.arc(knobX, cy, 7, 0, Math.PI * 2);
        cr.setLineWidth(1);
        cr.setSourceRGBA(0, 0, 0, 0.22);
        cr.stroke();
    }
});

export default class AutoBrightnessSyncPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(540, 620);
        window.set_search_enabled(true);

        const cssProvider = new Gtk.CssProvider();
        cssProvider.load_from_string(PREFS_CSS);
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(),
            cssProvider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
        );

        const autoIcon = Gio.icon_new_for_string(`${this.path}/icons/auto-brightness-symbolic.svg`);

        const toast = title => window.add_toast(new Adw.Toast({title, timeout: 2}));
        const resetKeys = (keys, label) => {
            for (const key of keys)
                settings.reset(key);
            toast(`${label} reset`);
        };

        // =====================================================================
        // PAGE 1: BRIGHTNESS
        // =====================================================================
        const brightnessPage = new Adw.PreferencesPage({
            title: 'Brightness',
            icon_name: 'display-brightness-symbolic',
        });
        window.add(brightnessPage);

        // --- Control Target & 3-Way Cycling ---
        const modeGroup = new Adw.PreferencesGroup({title: 'Control Target'});
        brightnessPage.add(modeGroup);

        const modeRow = this._makeSegmentedRow(
            settings,
            'auto-brightness-mode',
            'Mode',
            '',
            [
                {value: 'sync-slider', label: 'Sync Slider'},
                {value: 'gnome-native', label: 'GNOME Native'},
            ]
        );
        modeGroup.add(modeRow);

        const threeWayRow = new Adw.SwitchRow({
            title: 'Three-Way Toggle',
            subtitle: 'Off → Sync Slider → GNOME Native',
        });
        settings.bind('three-way-toggle', threeWayRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        modeGroup.add(threeWayRow);

        // --- Brightness Range ---
        const rangeGroup = new Adw.PreferencesGroup({
            title: 'Brightness Range',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['min-brightness', 'max-brightness'], 'Range')
            ),
        });
        brightnessPage.add(rangeGroup);

        const rangeRow = new Adw.PreferencesRow({activatable: false});
        const rangeBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            margin_top: 10,
            margin_bottom: 10,
            margin_start: 14,
            margin_end: 14,
        });

        const rangeHeader = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 6,
            valign: Gtk.Align.CENTER,
        });
        rangeHeader.append(new Gtk.Label({label: 'Min – Max', xalign: 0, hexpand: true}));

        const initMin = settings.get_int('min-brightness');
        const initMax = settings.get_int('max-brightness');

        const minSpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({lower: 0, upper: 95, step_increment: 1, page_increment: 5, value: initMin}),
            numeric: true,
            width_chars: 3,
            valign: Gtk.Align.CENTER,
        });
        const maxSpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({lower: 5, upper: 100, step_increment: 1, page_increment: 5, value: initMax}),
            numeric: true,
            width_chars: 3,
            valign: Gtk.Align.CENTER,
        });

        rangeHeader.append(minSpin);
        rangeHeader.append(new Gtk.Label({label: '% –', css_classes: ['dim-label']}));
        rangeHeader.append(maxSpin);
        rangeHeader.append(new Gtk.Label({label: '%', css_classes: ['dim-label']}));
        rangeBox.append(rangeHeader);

        const dualSlider = new DualRangeSlider({minValue: initMin, maxValue: initMax, step: 1, minGap: 5});
        rangeBox.append(dualSlider);

        const endpointsBox = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, margin_start: 6, margin_end: 6});
        endpointsBox.append(new Gtk.Label({label: '0%', xalign: 0, hexpand: true, css_classes: ['caption', 'dim-label']}));
        endpointsBox.append(new Gtk.Label({label: '50%', xalign: 0.5, hexpand: true, css_classes: ['caption', 'dim-label']}));
        endpointsBox.append(new Gtk.Label({label: '100%', xalign: 1, hexpand: true, css_classes: ['caption', 'dim-label']}));
        rangeBox.append(endpointsBox);

        let syncingRange = false;
        const applyRange = (lo, hi) => {
            if (syncingRange)
                return;
            syncingRange = true;
            lo = Math.max(0, Math.min(95, Math.round(lo)));
            hi = Math.max(5, Math.min(100, Math.round(hi)));
            if (lo > hi - 5)
                hi = Math.min(100, lo + 5);
            if (hi < lo + 5)
                lo = Math.max(0, hi - 5);

            dualSlider.setRange(lo, hi);
            minSpin.set_value(lo);
            maxSpin.set_value(hi);
            if (settings.get_int('min-brightness') !== lo)
                settings.set_int('min-brightness', lo);
            if (settings.get_int('max-brightness') !== hi)
                settings.set_int('max-brightness', hi);
            syncingRange = false;
        };

        dualSlider.connect('range-changed', (_s, lo, hi) => applyRange(lo, hi));
        minSpin.connect('value-changed', () => applyRange(minSpin.get_value_as_int(), Math.max(maxSpin.get_value_as_int(), minSpin.get_value_as_int() + 5)));
        maxSpin.connect('value-changed', () => applyRange(Math.min(minSpin.get_value_as_int(), maxSpin.get_value_as_int() - 5), maxSpin.get_value_as_int()));

        const syncRangeFromSettings = () => {
            if (syncingRange)
                return;
            syncingRange = true;
            const lo = settings.get_int('min-brightness');
            const hi = settings.get_int('max-brightness');
            dualSlider.setRange(lo, hi);
            minSpin.set_value(lo);
            maxSpin.set_value(hi);
            syncingRange = false;
        };
        settings.connect('changed::min-brightness', syncRangeFromSettings);
        settings.connect('changed::max-brightness', syncRangeFromSettings);

        rangeRow.set_child(rangeBox);
        rangeGroup.add(rangeRow);

        // --- Smooth Glide + Real-Icon Live Preview ---
        const glideGroup = new Adw.PreferencesGroup({
            title: 'Smooth Glide',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['smooth-transition', 'transition-duration'], 'Smooth glide')
            ),
        });
        brightnessPage.add(glideGroup);

        const smoothRow = new Adw.SwitchRow({title: 'Smooth Transitions'});
        settings.bind('smooth-transition', smoothRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        glideGroup.add(smoothRow);

        const glideSliderRow = this._makeEditableSliderRow({
            settings,
            key: 'transition-duration',
            title: 'Full-Range Speed (0% → 100%)',
            lower: 0,
            upper: 10000,
            step: 100,
            displayScale: 1000,
            digits: 1,
            unit: 's',
            marks: [
                {value: 0, label: '0s'},
                {value: 4, label: '4s'},
                {value: 10, label: '10s'},
            ],
        });
        settings.bind('smooth-transition', glideSliderRow, 'sensitive', Gio.SettingsBindFlags.GET);
        glideGroup.add(glideSliderRow);

        const previewRow = new Adw.PreferencesRow({activatable: false});
        const previewBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 10,
            margin_top: 8,
            margin_bottom: 8,
            margin_start: 14,
            margin_end: 14,
            valign: Gtk.Align.CENTER,
        });
        const glidePreview = new GlidePreviewWidget();
        const playBtn = new Gtk.Button({
            icon_name: 'media-playback-start-symbolic',
            tooltip_text: 'Preview glide animation',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat', 'circular'],
        });
        playBtn.connect('clicked', () => {
            glidePreview.play(
                settings.get_int('transition-duration'),
                settings.get_boolean('smooth-transition')
            );
        });
        previewBox.append(glidePreview);
        previewBox.append(playBtn);
        previewRow.set_child(previewBox);
        settings.bind('smooth-transition', previewRow, 'sensitive', Gio.SettingsBindFlags.GET);
        glideGroup.add(previewRow);

        // --- Display ---
        const displayGroup = new Adw.PreferencesGroup({title: 'Display'});
        brightnessPage.add(displayGroup);

        const internalOnlyRow = new Adw.SwitchRow({
            title: 'Internal Panel Only',
            subtitle: 'Ignore external monitors',
        });
        settings.bind('internal-panel-only', internalOnlyRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        displayGroup.add(internalOnlyRow);

        // =====================================================================
        // PAGE 2: BEHAVIOR
        // =====================================================================
        const panelPage = new Adw.PreferencesPage({
            title: 'Behavior',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(panelPage);

        // --- Visual Quick Settings Style Picker (Real GTK Icons) ---
        const styleGroup = new Adw.PreferencesGroup({
            title: 'Quick Settings Style',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['panel-control-style', 'show-tooltip', 'tooltip-delay-ms'], 'Quick Settings style')
            ),
        });
        panelPage.add(styleGroup);

        const styleRow = new Adw.PreferencesRow({activatable: false});
        const styleGrid = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 10,
            homogeneous: true,
            margin_top: 12,
            margin_bottom: 12,
            margin_start: 12,
            margin_end: 12,
        });

        const styleCards = [
            {id: 'slider-right', title: 'Slider Button'},
            {id: 'slider-left', title: 'Slider Icon'},
            {id: 'qs-tile', title: 'Quick Tile'},
        ].map(def => {
            const cardObj = this._makeStylePreviewCard(def.id, def.title, autoIcon, () => {
                settings.set_string('panel-control-style', def.id);
            });
            styleGrid.append(cardObj.widget);
            return {id: def.id, ...cardObj};
        });

        const tooltipRow = new Adw.ActionRow({title: 'Hover Tooltip'});
        const tooltipControls = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 8,
            valign: Gtk.Align.CENTER,
        });
        const tooltipDelaySpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 10,
                step_increment: 0.5,
                page_increment: 1,
                value: settings.get_int('tooltip-delay-ms') / 1000,
            }),
            digits: 1,
            numeric: true,
            width_chars: 4,
            valign: Gtk.Align.CENTER,
            tooltip_text: 'Hover delay (seconds)',
        });
        const tooltipUnit = new Gtk.Label({label: 's', css_classes: ['dim-label'], valign: Gtk.Align.CENTER});
        const tooltipSwitch = new Gtk.Switch({valign: Gtk.Align.CENTER});
        settings.bind('show-tooltip', tooltipSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('show-tooltip', tooltipDelaySpin, 'sensitive', Gio.SettingsBindFlags.GET);
        settings.bind('show-tooltip', tooltipUnit, 'sensitive', Gio.SettingsBindFlags.GET);

        let syncingTipDelay = false;
        tooltipDelaySpin.connect('value-changed', () => {
            if (syncingTipDelay)
                return;
            syncingTipDelay = true;
            const ms = Math.round(tooltipDelaySpin.get_value() * 1000);
            if (settings.get_int('tooltip-delay-ms') !== ms)
                settings.set_int('tooltip-delay-ms', ms);
            syncingTipDelay = false;
        });
        settings.connect('changed::tooltip-delay-ms', () => {
            if (syncingTipDelay)
                return;
            syncingTipDelay = true;
            tooltipDelaySpin.set_value(settings.get_int('tooltip-delay-ms') / 1000);
            syncingTipDelay = false;
        });

        tooltipControls.append(tooltipDelaySpin);
        tooltipControls.append(tooltipUnit);
        tooltipControls.append(tooltipSwitch);
        tooltipRow.add_suffix(tooltipControls);
        tooltipRow.activatable_widget = tooltipSwitch;

        const syncStyleCards = () => {
            const current = settings.get_string('panel-control-style');
            for (const item of styleCards)
                item.setSelected(item.id === current);
            tooltipRow.sensitive = current === 'slider-right' || current === 'slider-left';
        };
        syncStyleCards();
        settings.connect('changed::panel-control-style', syncStyleCards);

        styleRow.set_child(styleGrid);
        styleGroup.add(styleRow);
        styleGroup.add(tooltipRow);

        // --- Manual Override Recovery ---
        const manualGroup = new Adw.PreferencesGroup({
            title: 'Manual Override',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['reenable-after-manual', 'reenable-delay-minutes'], 'Manual override')
            ),
        });
        panelPage.add(manualGroup);

        const manualResumeRow = new Adw.SwitchRow({
            title: 'Auto-Resume After Delay',
            subtitle: 'Manual brightness changes only',
        });
        settings.bind('reenable-after-manual', manualResumeRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        manualGroup.add(manualResumeRow);

        const delaySliderRow = this._makeEditableSliderRow({
            settings,
            key: 'reenable-delay-minutes',
            title: 'Resume Delay',
            lower: 1,
            upper: 240,
            step: 1,
            displayScale: 1,
            digits: 0,
            unit: 'min',
            marks: [
                {value: 1, label: '1m'},
                {value: 60, label: '1h'},
                {value: 240, label: '4h'},
            ],
        });
        settings.bind('reenable-after-manual', delaySliderRow, 'sensitive', Gio.SettingsBindFlags.GET);
        manualGroup.add(delaySliderRow);

        // --- Session Events ---
        const sessionGroup = new Adw.PreferencesGroup({
            title: 'Session Events',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['wake-mode', 'unlock-mode'], 'Session events')
            ),
        });
        panelPage.add(sessionGroup);

        const eventOptions = [
            {value: 'off', label: 'Off'},
            {value: 'oneshot', label: 'One-Shot'},
            {value: 'on', label: 'Turn On'},
        ];
        sessionGroup.add(this._makeSegmentedRow(settings, 'wake-mode', 'On Wake', '', eventOptions));
        sessionGroup.add(this._makeSegmentedRow(settings, 'unlock-mode', 'On Unlock', '', eventOptions));

        // --- Shortcut & Reset ---
        const shortcutGroup = new Adw.PreferencesGroup({
            title: 'Shortcut',
            header_suffix: this._makeSectionResetButton(() =>
                resetKeys(['toggle-auto-brightness', 'show-osd'], 'Shortcut')
            ),
        });
        panelPage.add(shortcutGroup);

        shortcutGroup.add(this._buildShortcutRow(settings, window));

        const osdRow = new Adw.SwitchRow({title: 'Shortcut OSD'});
        settings.bind('show-osd', osdRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        shortcutGroup.add(osdRow);

        const footerGroup = new Adw.PreferencesGroup();
        panelPage.add(footerGroup);

        const resetAllRow = new Adw.ActionRow({title: 'Reset All Settings'});
        const resetAllBtn = new Gtk.Button({
            label: 'Reset',
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetAllBtn.connect('clicked', () => {
            resetKeys([...BRIGHTNESS_KEYS, ...AUTOMATION_KEYS], 'All settings');
        });
        resetAllRow.add_suffix(resetAllBtn);
        footerGroup.add(resetAllRow);

        // Sync sensitivity based on Control Target + Three-Way Toggle
        const syncModeSensitivity = () => {
            const threeWay = settings.get_boolean('three-way-toggle');
            const isSync = settings.get_string('auto-brightness-mode') !== 'gnome-native';
            const syncEnabled = threeWay || isSync;

            modeRow.sensitive = !threeWay;
            rangeGroup.sensitive = syncEnabled;
            glideGroup.sensitive = syncEnabled;
            displayGroup.sensitive = syncEnabled;
            manualGroup.sensitive = syncEnabled;
        };
        syncModeSensitivity();
        settings.connect('changed::auto-brightness-mode', syncModeSensitivity);
        settings.connect('changed::three-way-toggle', syncModeSensitivity);
    }

    _makeStylePreviewCard(styleId, title, autoIcon, onSelect) {
        const outer = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            hexpand: true,
        });

        let isSelected = false;

        const drawing = new Gtk.DrawingArea({
            hexpand: true,
            height_request: 64,
        });

        drawing.set_draw_func((_a, cr, w, h) => {
            const accent = getAccentRGBA();
            const isDark = Adw.StyleManager.get_default().dark;

            // Outer card background + border
            roundedRect(cr, 1.5, 1.5, w - 3, h - 3, 12);
            if (isDark)
                cr.setSourceRGBA(1, 1, 1, isSelected ? 0.09 : 0.04);
            else
                cr.setSourceRGBA(0, 0, 0, isSelected ? 0.06 : 0.03);
            cr.fillPreserve();

            cr.setLineWidth(isSelected ? 2 : 1);
            if (isSelected)
                cr.setSourceRGBA(accent.red, accent.green, accent.blue, 0.95);
            else
                cr.setSourceRGBA(isDark ? 1 : 0, isDark ? 1 : 0, isDark ? 1 : 0, 0.14);
            cr.stroke();

            const cy = h / 2;
            const fg = isDark ? 1 : 0;

            if (styleId === 'slider-right' || styleId === 'slider-left') {
                const trackStart = 34;
                const trackEnd = styleId === 'slider-right' ? w - 36 : w - 16;
                const trackW = Math.max(20, trackEnd - trackStart);
                const knobX = trackStart + trackW * 0.62;

                // Track background
                roundedRect(cr, trackStart, cy - 2, trackW, 4, 2);
                cr.setSourceRGBA(fg, fg, fg, 0.22);
                cr.fill();

                // Active fill
                roundedRect(cr, trackStart, cy - 2, knobX - trackStart, 4, 2);
                cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1.0);
                cr.fill();

                // Slider knob
                cr.arc(knobX, cy, 5.5, 0, Math.PI * 2);
                cr.setSourceRGBA(1, 1, 1, 1);
                cr.fill();

                // Right accent circle behind real Auto icon
                if (styleId === 'slider-right') {
                    cr.arc(w - 20, cy, 11, 0, Math.PI * 2);
                    cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1.0);
                    cr.fill();
                }
            } else {
                // Quick Settings Tile preview
                const tileW = Math.min(w - 22, 118);
                const tileH = 30;
                const tx = (w - tileW) / 2;
                const ty = (h - tileH) / 2;

                roundedRect(cr, tx, ty, tileW, tileH, 15);
                cr.setSourceRGBA(accent.red, accent.green, accent.blue, 1.0);
                cr.fill();

                // Two crisp mini text bars inside tile
                roundedRect(cr, tx + 32, cy - 4.5, tileW - 44, 3.5, 1.75);
                cr.setSourceRGBA(1, 1, 1, 0.92);
                cr.fill();
                roundedRect(cr, tx + 32, cy + 2, (tileW - 44) * 0.6, 2.5, 1.25);
                cr.setSourceRGBA(1, 1, 1, 0.55);
                cr.fill();
            }
        });

        // Overlay real GTK symbolic icons cleanly at the exact positions
        const overlay = new Gtk.Overlay({hexpand: true});
        overlay.set_child(drawing);

        if (styleId === 'slider-right') {
            overlay.add_overlay(new Gtk.Image({
                icon_name: 'display-brightness-symbolic',
                pixel_size: 14,
                halign: Gtk.Align.START,
                valign: Gtk.Align.CENTER,
                margin_start: 13,
            }));
            overlay.add_overlay(new Gtk.Image({
                gicon: autoIcon,
                pixel_size: 13,
                halign: Gtk.Align.END,
                valign: Gtk.Align.CENTER,
                margin_end: 13,
                css_classes: ['abs-icon-white'],
            }));
        } else if (styleId === 'slider-left') {
            overlay.add_overlay(new Gtk.Image({
                gicon: autoIcon,
                pixel_size: 14,
                halign: Gtk.Align.START,
                valign: Gtk.Align.CENTER,
                margin_start: 13,
            }));
        } else {
            overlay.add_overlay(new Gtk.Image({
                gicon: autoIcon,
                pixel_size: 14,
                halign: Gtk.Align.START,
                valign: Gtk.Align.CENTER,
                margin_start: 22,
                css_classes: ['abs-icon-white'],
            }));
        }

        const label = new Gtk.Label({
            label: title,
            css_classes: ['caption'],
            halign: Gtk.Align.CENTER,
        });

        const click = new Gtk.GestureClick();
        click.connect('released', () => onSelect());
        outer.add_controller(click);

        outer.append(overlay);
        outer.append(label);

        return {
            widget: outer,
            setSelected: selected => {
                isSelected = selected;
                if (selected)
                    label.add_css_class('accent');
                else
                    label.remove_css_class('accent');
                drawing.queue_draw();
            },
        };
    }

    _makeSectionResetButton(onClick) {
        const btn = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: 'Reset section',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        btn.connect('clicked', onClick);
        return btn;
    }

    _makeEditableSliderRow({settings, key, title, lower, upper, step, displayScale = 1, digits = 0, unit = '', marks = []}) {
        const row = new Adw.PreferencesRow({activatable: false});
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 4,
            margin_top: 10,
            margin_bottom: 10,
            margin_start: 14,
            margin_end: 14,
        });

        const dispLower = lower / displayScale;
        const dispUpper = upper / displayScale;
        const dispStep = step / displayScale;
        const dispInit = settings.get_int(key) / displayScale;

        const header = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 6,
            valign: Gtk.Align.CENTER,
        });
        header.append(new Gtk.Label({label: title, xalign: 0, hexpand: true}));

        const spin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: dispLower,
                upper: dispUpper,
                step_increment: dispStep,
                page_increment: dispStep * 5,
                value: dispInit,
            }),
            digits,
            numeric: true,
            width_chars: digits > 0 ? 4 : 3,
            valign: Gtk.Align.CENTER,
        });
        header.append(spin);
        if (unit)
            header.append(new Gtk.Label({label: unit, css_classes: ['dim-label'], valign: Gtk.Align.CENTER}));
        box.append(header);

        const scale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                lower: dispLower,
                upper: dispUpper,
                step_increment: dispStep,
                page_increment: dispStep * 5,
                value: dispInit,
            }),
            draw_value: false,
            hexpand: true,
        });

        for (const m of marks)
            scale.add_mark(m.value, Gtk.PositionType.BOTTOM, m.label);

        let updating = false;
        const commitDisplayVal = dispVal => {
            if (updating)
                return;
            updating = true;
            const rawInt = Math.max(lower, Math.min(upper, Math.round(dispVal * displayScale)));
            const cleanDisp = rawInt / displayScale;
            scale.set_value(cleanDisp);
            spin.set_value(cleanDisp);
            if (settings.get_int(key) !== rawInt)
                settings.set_int(key, rawInt);
            updating = false;
        };

        scale.connect('value-changed', () => commitDisplayVal(scale.get_value()));
        spin.connect('value-changed', () => commitDisplayVal(spin.get_value()));

        settings.connect(`changed::${key}`, () => {
            if (updating)
                return;
            updating = true;
            const cleanDisp = settings.get_int(key) / displayScale;
            scale.set_value(cleanDisp);
            spin.set_value(cleanDisp);
            updating = false;
        });

        box.append(scale);
        row.set_child(box);
        return row;
    }

    _makeSegmentedRow(settings, key, title, subtitle, options) {
        const row = new Adw.ActionRow({title, subtitle});
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            valign: Gtk.Align.CENTER,
            css_classes: ['linked'],
        });

        let firstBtn = null;
        const buttons = new Map();
        const currentVal = settings.get_string(key);

        for (const opt of options) {
            const btn = new Gtk.ToggleButton({
                label: opt.label,
                active: opt.value === currentVal,
            });
            if (firstBtn)
                btn.set_group(firstBtn);
            else
                firstBtn = btn;

            btn.connect('toggled', () => {
                if (btn.active && settings.get_string(key) !== opt.value)
                    settings.set_string(key, opt.value);
            });
            buttons.set(opt.value, btn);
            box.append(btn);
        }

        settings.connect(`changed::${key}`, () => {
            const v = settings.get_string(key);
            const btn = buttons.get(v);
            if (btn && !btn.active)
                btn.active = true;
        });

        row.add_suffix(box);
        return row;
    }

    _buildShortcutRow(settings, window) {
        const row = new Adw.ActionRow({
            title: 'Toggle Auto Brightness',
            activatable: true,
        });

        const shortcutLabel = new Gtk.ShortcutLabel({
            disabled_text: 'Disabled',
            valign: Gtk.Align.CENTER,
        });

        const updateLabel = () => {
            const bindings = settings.get_strv('toggle-auto-brightness');
            shortcutLabel.accelerator = bindings[0] ?? '';
        };
        updateLabel();
        settings.connect('changed::toggle-auto-brightness', updateLabel);

        row.add_suffix(shortcutLabel);

        row.connect('activated', () => {
            const dialog = new Adw.MessageDialog({
                transient_for: window,
                modal: true,
                heading: 'Set Shortcut',
                body: 'Press keys, Backspace to clear, or Escape to cancel.',
            });
            dialog.add_response('cancel', 'Cancel');

            const keyController = new Gtk.EventControllerKey();
            keyController.connect('key-pressed', (_ctrl, keyval, _keycode, state) => {
                const mask = state & Gtk.accelerator_get_default_mod_mask();

                if (keyval === Gdk.KEY_Escape && mask === 0) {
                    dialog.close();
                    return Gdk.EVENT_STOP;
                }

                if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                    settings.set_strv('toggle-auto-brightness', []);
                    dialog.close();
                    return Gdk.EVENT_STOP;
                }

                if (this._isModifierKey(keyval))
                    return Gdk.EVENT_PROPAGATE;

                const accel = Gtk.accelerator_name(keyval, mask);
                if (accel) {
                    settings.set_strv('toggle-auto-brightness', [accel]);
                    dialog.close();
                    return Gdk.EVENT_STOP;
                }
                return Gdk.EVENT_PROPAGATE;
            });

            dialog.add_controller(keyController);
            dialog.present();
        });

        return row;
    }

    _isModifierKey(keyval) {
        return [
            Gdk.KEY_Shift_L, Gdk.KEY_Shift_R,
            Gdk.KEY_Control_L, Gdk.KEY_Control_R,
            Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
            Gdk.KEY_Super_L, Gdk.KEY_Super_R,
            Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
            Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
        ].includes(keyval);
    }
}
