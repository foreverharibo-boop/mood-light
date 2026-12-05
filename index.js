// MoodLight v2 — AI-powered theme color override for SillyTavern
import { extension_settings, getContext } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';
import { analyzeTheme, analyzeVariableFile, VARIABLE_FILE_PROMPT, isShadowGeometry, isColorLink, deriveThemeColors } from './theme-import.js';

const EXT = 'moodlight';
const STYLE_ID = 'moodlight-override-style';
const VERSION = '1.4.1';

const DEFAULT_VARS = [
    { key: 'bodyColor', css: '--SmartThemeBodyColor', label: '기본 글자' },
    { key: 'blurTintColor', css: '--SmartThemeBlurTintColor', label: '패널 배경', tint: true },
    { key: 'borderColor', css: '--SmartThemeBorderColor', label: '기본 테두리' },
    { key: 'chatTintColor', css: '--SmartThemeChatTintColor', label: '채팅 배경', tint: true },
    { key: 'userMesColor', css: '--SmartThemeUserMesBlurTintColor', label: '내 말풍선 배경', tint: true },
    { key: 'botMesColor', css: '--SmartThemeBotMesBlurTintColor', label: '캐릭터 말풍선 배경', tint: true },
    { key: 'quoteColor', css: '--SmartThemeQuoteColor', label: '인용문 글자', themeLabels: { macretro: '대사·인용문 글자' } },
    { key: 'emColor', css: '--SmartThemeEmColor', label: '기울임 글자' },
    { key: 'underlineColor', css: '--SmartThemeUnderlineColor', label: '밑줄·기본 강조색' },
    { key: 'controlBgColor', css: '--moodlight-control-bg', label: '체크박스·조절 막대 배경', tint: true, direct: true, source: '--SmartThemeBodyColor' },
    { key: 'dropdownBgColor', css: '--moodlight-dropdown-bg', label: '선택 목록 배경', description: '컴퓨터용 펼침 목록의 배경색입니다.', tint: true, direct: true, source: '--SmartThemeBlurTintColor' },
    { key: 'iriver13hl', css: '--iriver13-hl', label: '대사 형광펜 배경', direct: true, theme: 'iriver', source: '--SmartThemeBorderColor' },
    { key: 'iriver13dlg', css: '--iriver13-dlg', label: '대사 글자', direct: true, theme: 'iriver', source: '--SmartThemeBodyColor' },
    { key: 'iriverIcon', css: '--iriver-muted', label: '아이콘·보조 표시', direct: true, theme: 'iriver' },
    // Keep existing palette keys, but bind them to the real macRetro variables.
    { key: 'macHlLine', css: '--accentColor', label: '강조색·대사 테두리', description: '대사 양옆 선, 인용문·표 테두리, 추론 제목 등에 쓰입니다.', theme: 'macretro' },
    { key: 'macPromptBg', css: '--buttonFill', label: '버튼·입력칸 배경', description: '버튼, 입력칸, 태그, 프롬프트 항목의 배경색입니다.', tint: true, theme: 'macretro', fallback: '#ffffff' },
    { key: 'macUtility', css: '--utilityColor', label: '보조·비활성 글자', alpha: 0.5, theme: 'macretro', fallback: '#000000' },
    { key: 'macNavBg', css: '--navBackgroundColor', label: '상단·입력줄 배경', tint: true, theme: 'macretro', source: '--SmartThemeBlurTintColor' },
    { key: 'macMenuBg', css: '--menuBackgroundColor', label: '메뉴·설정창 배경', tint: true, theme: 'macretro', source: '--SmartThemeBlurTintColor' },
    { key: 'macOverlay', css: '--accentColorOverlay', label: '대사·강조 배경', description: '대사, 이름 영역, 인용문, 표 등의 옅은 배경색입니다.', tint: true, alpha: 0.05, theme: 'macretro', source: '--SmartThemeBorderColor' },
    { key: 'macScroll', css: '--scrollBarColor', label: '스크롤·조절 손잡이', theme: 'macretro', source: '--SmartThemeUnderlineColor' },
    { key: 'macShadow', css: '--boxShadowSubtle', label: '기본 그림자', direct: true, decorative: true, theme: 'macretro', source: '--SmartThemeBorderColor' },
    { key: 'macAccentShadow', css: '--boxShadowSubtleAlt', label: '추론·표 그림자', direct: true, decorative: true, theme: 'macretro', source: '--SmartThemeUnderlineColor' },
    { key: 'macWarning', css: '--warning', label: '경고 글자', theme: 'macretro', fallback: '#ce3636' },
    { key: 'macHover', css: '--crimson-hover', label: '버튼에 마우스를 올렸을 때', tint: true, alpha: 0.1, theme: 'macretro', source: '--SmartThemeUnderlineColor' },
];

// 테마 전용 변수 → 직접 셀렉터 매핑
const DIRECT_RULES = {
    // SillyTavern uses the main text color as a background for these controls.
    // Keep them independently themeable so Text remains a foreground color.
    controlBgColor: (hex) => {
        const tick = contrastText(hex);
        return [
            `:root { --SmartThemeCheckboxTickColor: ${tick} !important; }`,
            `input[type="checkbox"] { background-color: ${hex} !important; }`,
            `.neo-range-slider, input[type="range"] { background-color: ${hex} !important; }`,
        ].join('\n');
    },

    // Select2 otherwise reuses --SmartThemeBodyColor for option backgrounds.
    dropdownBgColor: (hex) => {
        return [
            `.select2-dropdown { background-color: ${hex} !important; }`,
            `.select2-results__option, .select2-results .select2-results__option--selectable, .select2-results .select2-results__option--group { background-color: ${hex} !important; }`,
        ].join('\n');
    },

    // iRiver v1.3 — <q> 태그 기반
    iriver13hl: (hex) => `.mes_text q { background-color: ${hexToRgba(hex, 0.28)} !important; }`,
    iriver13dlg: (hex) => `.mes_text q { color: ${hex} !important; }`,

    // macRetro shadows contain offsets as well as a color. Preserve the shape.
    macShadow: (hex) => `:root { --boxShadowSubtle: 2px 2px 0px ${hex} !important; }`,
    macAccentShadow: (hex) => `:root { --boxShadowSubtleAlt: 2px 2px 0px ${hex} !important; }`,

    // iRiver 아이콘
    iriverIcon: (hex) => {
        return [
            `.drawer-icon.closedIcon::before { color: ${hex} !important; }`,
            `#completion_prompt_manager, #completion_prompt_manager_list, .completion_prompt_manager_prompt_disabled, .prompt-manager-inspect-action { color: ${hex} !important; }`,
            `.mes_reasoning_actions, .mes_reasoning_actions .menu_button, .mes_reasoning_actions .mes_button, .mes_reasoning_actions .edit_button { color: ${hex} !important; }`,
            `.mes_block .ch_name .timestamp { color: ${hex} !important; }`,
            `.swipes-counter { color: ${hex} !important; }`,
            `.swipe_left, .swipe_right { color: ${hex} !important; }`,
            `.mes .mes_buttons .mes_button { color: ${hex} !important; }`,
            `#leftSendForm > div, #rightSendForm > div, #send_but, #send_form .mes_stop { color: ${hex} !important; }`,
        ].join('\n');
    },
};

const HARMONY_TYPES = [
    { id: 'complementary',       label: '보색',      angles: [180] },
    { id: 'analogous',           label: '유사색',    angles: [-30, 30] },
    { id: 'triadic',             label: '삼각',      angles: [120, 240] },
    { id: 'split-complementary', label: '분할보색',  angles: [150, 210] },
    { id: 'tetradic',            label: '사각',      angles: [90, 180, 270] },
];

const DEFAULT_SETTINGS = { selectedProfile: '', presets: [], activePresetId: null, customVars: [], disabledVars: [] };
let currentColors = null, modalEl = null, busy = false;
let busyControls = [];

// ========== SETTINGS ==========
function loadSettings() {
    if (!extension_settings[EXT]) extension_settings[EXT] = structuredClone(DEFAULT_SETTINGS);
    const s = extension_settings[EXT];
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS))
        if (s[k] === undefined) s[k] = typeof v === 'object' ? structuredClone(v) : v;
    // Older presets predate the independent Control/Dropdown colors.
    // Fill them from the closest existing palette colors without discarding data.
    if (Array.isArray(s.presets)) {
        for (const preset of s.presets) {
            if (preset?.colors) preset.colors = normalizeColors(preset.colors);
        }
    }
    // Keep the legacy fields intact. Copy old presets into both built-in slots
    // so existing palettes remain available without mixing theme-specific rules.
    if (!Array.isArray(s.slots) || !s.slots.length) {
        s.slots = [makeSlot('macretro', '맥레트로', 'macretro'), makeSlot('iriver', '아이리버', 'iriver')];
        for (const slot of s.slots) {
            slot.customVars = structuredClone(s.customVars || []);
            slot.disabledVars = [...(s.disabledVars || [])];
            slot.presets = structuredClone(s.presets || []);
            slot.activePresetId = s.activePresetId;
            const preset = slot.presets.find(p => p.id === slot.activePresetId);
            slot.colors = preset ? { ...preset.colors } : null;
            slot.appliedColors = preset ? { ...preset.colors } : null;
        }
        const theme = getContext().powerUserSettings;
        const css = theme?.custom_css || document.getElementById('custom-style')?.textContent || '';
        s.activeSlotId = /iriver/i.test(`${theme?.theme || ''} ${css}`) ? 'iriver'
            : /mac.?retro|--accentColor|--buttonFill/i.test(`${theme?.theme || ''} ${css}`) ? 'macretro' : 'iriver';
        save();
    }
    if (!s.slots.some(slot => slot.id === s.activeSlotId)) s.activeSlotId = s.slots[0].id;
    if (s.variableSchemaVersion !== 2) {
        // A newly built-in variable may already exist as a user variable.
        // Reuse its saved colors instead of showing two controls for one CSS value.
        for (const slot of s.slots) {
            const defaults = slot.theme === 'imported' ? [] : DEFAULT_VARS.filter(v => !v.theme || v.theme === slot.theme);
            slot.customVars = (slot.customVars || []).filter(custom => {
                const builtIn = defaults.find(v => v.css === custom.css);
                if (!builtIn) return true;
                for (const colors of [slot.colors, slot.appliedColors, ...slot.presets.map(p => p.colors)]) {
                    if (colors && colors[builtIn.key] === undefined && colors[custom.key] !== undefined) colors[builtIn.key] = colors[custom.key];
                }
                return false;
            });
        }
        s.variableSchemaVersion = 2; save();
    }
}
function s() { return extension_settings[EXT]; }
function save() { saveSettingsDebounced(); }

// ========== THEME SLOTS ==========
function makeSlot(id, name, theme = 'custom') {
    return { id, name, theme, customVars: [], disabledVars: [], detachedVars: [], appliedDetachedVars: [], presets: [], activePresetId: null, colors: null, appliedColors: null };
}
function makeId() { return globalThis.crypto?.randomUUID?.() || `ml_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`; }
function activeSlot() { return s().slots.find(slot => slot.id === s().activeSlotId); }
function switchSlot(id) {
    if (busy || !s().slots.some(slot => slot.id === id)) return false;
    activeSlot().colors = currentColors ? { ...currentColors } : null;
    s().activeSlotId = id;
    currentColors = activeSlot().colors ? { ...activeSlot().colors } : null;
    for (const key of Object.keys(_alphaCache)) delete _alphaCache[key];
    renderInjection(activeSlot().appliedColors, activeSlot().appliedDetachedVars || []);
    save();
    if (modalEl) refreshSlotUI(modalEl);
    return true;
}
function addSlot(name) {
    name = name.trim();
    if (!name || busy) return false;
    const slot = makeSlot(`slot_${makeId()}`, name);
    s().slots.push(slot);
    switchSlot(slot.id);
    return true;
}
function deleteSlot(id) {
    if (busy || ['macretro', 'iriver'].includes(id) || !s().slots.some(slot => slot.id === id)) return false;
    const next = s().slots.find(slot => slot.id !== id);
    if (!next) return false;
    if (s().activeSlotId === id) switchSlot(next.id);
    s().slots = s().slots.filter(slot => slot.id !== id);
    save(); if (modalEl) refreshSlotUI(modalEl);
    return true;
}
function refreshSlotUI(ct) {
    const select = ct.querySelector('.ml-slot-select');
    select.replaceChildren();
    for (const slot of s().slots) {
        const option = document.createElement('option');
        option.value = slot.id; option.textContent = slot.name; select.appendChild(option);
    }
    select.value = s().activeSlotId;
    ct.querySelector('.ml-slot-delete-open').hidden = ['macretro', 'iriver'].includes(s().activeSlotId);
    ct.querySelector('.ml-slot-delete-row').hidden = true;
    ct.querySelector('.ml-vars-title').textContent = `${activeSlot().name} · 변수 관리`;
    ct.querySelector('.ml-mood').value = '';
    if (currentColors) renderColors(currentColors, ct);
    else ct.querySelector('.ml-colors').replaceChildren();
    ct.querySelector('.ml-actions').style.display = currentColors ? 'flex' : 'none';
    renderPresets(ct);
    if (ct.querySelector('.ml-vars-panel').classList.contains('open')) renderVars(ct);
    setStatus('', ct); updateGenBtn();
}
function setBusy(value) {
    busy = value;
    if (value) {
        busyControls = Array.from(document.querySelectorAll('.moodlight-backdrop button, .moodlight-backdrop input, .moodlight-backdrop select, #moodlight-profile-select'))
            .filter(el => !el.matches('.ml-close, .ml-vars-back')).map(el => [el, el.disabled]);
        for (const [el] of busyControls) el.disabled = true;
    } else {
        for (const [el, disabled] of busyControls) el.disabled = disabled;
        busyControls = [];
    }
}

// ========== VARIABLES ==========
function getVars() {
    const slot = activeSlot();
    const defaults = slot.theme === 'imported' ? [] : DEFAULT_VARS.filter(v => !v.theme || v.theme === slot.theme);
    return [...defaults.map(v => ({ ...v, label: v.themeLabels?.[slot.theme] || v.label })), ...(slot.customVars || []).map(v => ({ ...v, custom: true }))];
}
function isEnabled(css) { return !(activeSlot().disabledVars || []).includes(css); }
function toggleVar(css, on) {
    const d = activeSlot(); if (!d.disabledVars) d.disabledVars = [];
    d.disabledVars = on ? d.disabledVars.filter(v => v !== css) : [...d.disabledVars, css];
    save();
}
function addVar(css, label) {
    if (!/^--[a-zA-Z_][a-zA-Z0-9_-]*$/.test(css) || getVars().some(v => v.css === css)) return false;
    const k = `custom_${makeId().replaceAll('-', '')}`;
    activeSlot().customVars.push({ key: k, css, label: label || css });
    if (currentColors) currentColors[k] = toHex(getComputedStyle(document.documentElement).getPropertyValue(css).trim() || '#888888');
    activeSlot().colors = currentColors ? { ...currentColors } : null;
    save(); return true;
}
function removeVar(css) {
    const d = activeSlot();
    const key = d.customVars.find(v => v.css === css)?.key;
    d.customVars = (d.customVars || []).filter(v => v.css !== css);
    d.disabledVars = (d.disabledVars || []).filter(v => v !== css);
    if (key && currentColors) delete currentColors[key];
    d.colors = currentColors ? { ...currentColors } : null;
    renderInjection(d.appliedColors, d.appliedDetachedVars || []); save();
}

// ========== CONNECTION ==========
function getProfiles() {
    const profiles = getContext().extensionSettings?.connectionManager?.profiles || extension_settings.connectionManager?.profiles || [];
    return profiles.filter(p => p?.id !== undefined && p.id !== null && String(p.id) !== '<None>')
        .map(p => ({ id: String(p.id), name: p.name || String(p.id) }));
}
async function getProfileService() {
    const service = getContext().ConnectionManagerRequestService;
    if (service?.sendRequest) return service;
    const module = await import('../../shared.js');
    if (!module.ConnectionManagerRequestService?.sendRequest) throw new Error('연결 프로필 요청 기능을 사용할 수 없습니다. 실리태번을 업데이트해 주세요.');
    return module.ConnectionManagerRequestService;
}

// ========== CSS INJECTION ==========
function getStyleEl() {
    let el = document.getElementById(STYLE_ID);
    if (!el) { el = document.createElement('style'); el.id = STYLE_ID; }
    if (el.parentElement !== document.head) document.head.appendChild(el);
    return el;
}
const inlineOverrides = new Map();
let lastApplicationReport = null;
function restoreInlineOverrides() {
    const style = document.documentElement.style;
    for (const [css, previous] of inlineOverrides) {
        // Do not undo a newer value written by the host or another extension.
        if (style.getPropertyValue(css) !== previous.applied || style.getPropertyPriority(css) !== 'important') continue;
        if (previous.value) style.setProperty(css, previous.value, previous.priority);
        else style.removeProperty(css);
    }
    inlineOverrides.clear();
}
function rootColorMatches(v, color, root = getComputedStyle(document.documentElement)) {
    const raw = root.getPropertyValue(v.css).trim();
    const actual = parseThemeColor(raw) || parseThemeColor(resolveColor(raw));
    const expected = parseThemeColor(processColor(v, color));
    return !!actual && !!expected && actual.color === expected.color && Math.abs(actual.alpha - expected.alpha) < 0.005;
}
function matchedColorRules() {
    const targets = ['html', 'body', '#top-bar', '#chat', '#chat .mes_text', '#send_form'].map(selector => ({ selector, element: document.querySelector(selector), rules: [] }));
    let inspected = 0;
    const visited = new Set();
    function walk(rules, source, conditions = []) {
        for (const rule of rules) {
            if (++inspected > 10000) return;
            if (rule.selectorText && rule.style) {
                const declarations = {};
                for (const property of ['color', 'background', 'background-color']) {
                    const value = rule.style.getPropertyValue(property);
                    if (value) declarations[property] = { value: value.replace(/url\([^)]*\)/gi, 'url([omitted])'), priority: rule.style.getPropertyPriority(property) };
                }
                if (Object.keys(declarations).length) for (const target of targets) {
                    try { if (target.element?.matches(rule.selectorText) && target.rules.length < 150) target.rules.push({ source, selector: rule.selectorText, conditions, declarations }); } catch {}
                }
            }
            if (rule.cssRules) {
                let next = conditions;
                if (rule.conditionText) {
                    const type = rule.constructor.name;
                    const active = type === 'CSSMediaRule' ? globalThis.matchMedia?.(rule.conditionText)?.matches ?? null : type === 'CSSSupportsRule' ? globalThis.CSS?.supports?.(rule.conditionText) ?? null : null;
                    next = [...conditions, { condition: rule.conditionText, active }];
                }
                walk(rule.cssRules, source, next);
            }
        }
    }
    let unreadableStylesheets = 0;
    for (const sheet of document.styleSheets) {
        if (visited.has(sheet) || sheet.disabled || sheet.ownerNode?.id === STYLE_ID) continue;
        visited.add(sheet);
        try {
            const source = sheet.ownerNode?.id || (sheet.href ? new URL(sheet.href, document.baseURI).pathname : 'inline-style');
            walk(sheet.cssRules, source);
        } catch { unreadableStylesheets++; }
    }
    return { unreadableStylesheets, truncated: inspected > 10000, elements: targets.filter(t => t.element).map(({ selector, element, rules }) => ({ selector,
        inline: { color: element.style.color, backgroundColor: element.style.backgroundColor }, rules })) };
}
function applicationReport(colors, detailed = false) {
    const root = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
    const variables = getVars().filter(v => colors?.[v.key] && isEnabled(v.css) && !v.direct);
    const checked = variables.filter(v => !isShadowGeometry(v.shadowGeometry));
    const mismatched = checked.filter(v => !rootColorMatches(v, colors[v.key], root)).map(v => v.css);
    const elementColors = {};
    for (const selector of ['#top-bar', '#chat', '#chat .mes_text', '#send_form']) {
        const el = document.querySelector(selector);
        if (el) { const style = getComputedStyle(el); elementColors[selector] = { color: style.color, background: style.backgroundColor }; }
    }
    const el = document.getElementById(STYLE_ID);
    const themeCss = document.getElementById('custom-style')?.textContent ?? getContext().powerUserSettings?.custom_css ?? '';
    const referenced = new Set(Array.from(themeCss.matchAll(/var\(\s*(--[\w-]+)/g), match => match[1]));
    const themeVars = variables.filter(v => !v.css.startsWith('--SmartTheme') && !v.css.startsWith('--moodlight-'));
    const themeReferences = { hasUserStyle: !!themeCss.trim(), slotVariables: themeVars.length, usedByUserStyle: themeVars.filter(v => referenced.has(v.css)).map(v => v.css) };
    return { version: VERSION, slot: activeSlot().name, theme: getContext().powerUserSettings?.theme || '',
        stylesheetConnected: !!el?.sheet, checked: checked.length, mismatched,
        inlineFallbacks: [...inlineOverrides.keys()], elementColors, themeReferences,
        ...(detailed ? { matchingRules: matchedColorRules() } : {}),
        variables: variables.map(v => ({ css: v.css, requested: colors[v.key], root: root.getPropertyValue(v.css).trim(), body: body.getPropertyValue(v.css).trim() })) };
}
function showApplicationResult(ct) {
    const report = lastApplicationReport;
    if (!report) return;
    const unused = report.themeReferences.hasUserStyle && report.themeReferences.slotVariables && !report.themeReferences.usedByUserStyle.length;
    const message = unused
        ? '현재 사용자 스타일에서 이 슬롯의 전용 변수 참조를 찾지 못했습니다. 「현재 테마에서 슬롯 만들기」로 실제 스타일을 분석해 주세요.'
        : report.mismatched.length
        ? `색상 ${report.mismatched.length}개의 적용값이 일치하지 않습니다. ↑ 내보내기 파일에 확인 정보를 담았습니다.`
        : `색상 적용 요청 완료 · 변수 ${report.checked}개 확인${report.inlineFallbacks.length ? ' · 겹친 스타일 재적용' : ''}. 화면이 그대로라면 ↑ 내보내기 파일을 보내 주세요.`;
    setStatus(message, ct);
}
const _alphaCache = {};
function readAlpha(css, fallback = 1) {
    if (_alphaCache[css] !== undefined) return _alphaCache[css];
    const el = document.getElementById(STYLE_ID), bk = el?.textContent || '';
    if (el) el.textContent = '';
    const raw = getComputedStyle(document.documentElement).getPropertyValue(css).trim();
    const resolved = raw ? resolveColor(raw) : '';
    if (el) el.textContent = bk;
    const m = resolved.match(/(?:,|\/)\s*([\d.]+)(%)?\s*\)$/);
    const hasAlpha = /^rgba\(/.test(resolved) || resolved.includes('/');
    const val = hasAlpha && m ? Math.max(0, Math.min(1, Number(m[1]) / (m[2] ? 100 : 1))) : resolved && !/var\(|color-mix\(/.test(resolved) ? 1 : fallback;
    _alphaCache[css] = val;
    return val;
}
function hexToRgba(hex, a) {
    const h = hex.replace('#','');
    return `rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`;
}
function processColor(v, c) {
    const hex = toHex(c);
    const fixed = Number.isFinite(v.fixedAlpha) && v.fixedAlpha >= 0 && v.fixedAlpha <= 1;
    const alpha = fixed ? v.fixedAlpha : v.tint || v.alpha !== undefined ? readAlpha(v.css, v.alpha ?? 1) : 1;
    const color = alpha >= 1 ? hex : hexToRgba(hex, alpha);
    return isShadowGeometry(v.shadowGeometry) ? `${v.shadowGeometry} ${color}` : color;
}
function linkedColors(colors) {
    return deriveThemeColors(getVars(), colors, activeSlot().detachedVars || [], parseThemeColor);
}
function editableVars() {
    return getVars().filter(v => !isColorLink(v.sourceValue) || (activeSlot().detachedVars || []).includes(v.css));
}
function renderInjection(colors, detached = activeSlot().detachedVars || []) {
    restoreInlineOverrides();
    if (!colors) { getStyleEl().textContent = ''; lastApplicationReport = null; return; }
    colors = normalizeColors(colors);
    const vars = getVars();
    const varLines = vars.filter(v => colors[v.key] && isEnabled(v.css) && !v.direct)
        .map(v => `${v.css}:${isColorLink(v.sourceValue) && !detached.includes(v.css) ? v.sourceValue : processColor(v, colors[v.key])} !important;`);
    const directLines = vars.filter(v => colors[v.key] && isEnabled(v.css) && v.direct && DIRECT_RULES[v.key])
        .map(v => DIRECT_RULES[v.key](toHex(colors[v.key])));

    let css = '';
    if (varLines.length) css += `:root{${varLines.join('')}}\n`;
    if (directLines.length) css += directLines.join('\n');
    const styleEl = getStyleEl();
    if (styleEl.textContent !== css) styleEl.textContent = css;
    // A stylesheet !important rule cannot override an inline !important value.
    // Fall back only for colors that the browser confirms did not take effect.
    const root = getComputedStyle(document.documentElement);
    for (const v of vars.filter(v => colors[v.key] && isEnabled(v.css) && !v.direct && !isShadowGeometry(v.shadowGeometry))) {
        if (rootColorMatches(v, colors[v.key], root)) continue;
        const style = document.documentElement.style;
        const value = isColorLink(v.sourceValue) && !detached.includes(v.css) ? v.sourceValue : processColor(v, colors[v.key]);
        const previous = { value: style.getPropertyValue(v.css), priority: style.getPropertyPriority(v.css) };
        style.setProperty(v.css, value, 'important');
        inlineOverrides.set(v.css, { ...previous, applied: style.getPropertyValue(v.css) });
    }
    lastApplicationReport = applicationReport(colors);
}
function injectColors(colors) {
    if (!colors) return;
    colors = linkedColors(normalizeColors(colors));
    renderInjection(colors);
    currentColors = { ...colors };
    activeSlot().colors = { ...colors };
    activeSlot().appliedColors = { ...colors };
    activeSlot().appliedDetachedVars = [...(activeSlot().detachedVars || [])];
    save();
}
function clearInjection() {
    restoreInlineOverrides(); lastApplicationReport = null;
    const el = document.getElementById(STYLE_ID); if (el) el.textContent = '';
    currentColors = null; activeSlot().activePresetId = null;
    activeSlot().colors = null; activeSlot().appliedColors = null;
    activeSlot().detachedVars = []; activeSlot().appliedDetachedVars = []; save();
}

function normalizeColors(colors) {
    const normalized = { ...colors };
    if (!normalized.controlBgColor) {
        normalized.controlBgColor = normalized.emColor || normalized.borderColor || normalized.bodyColor || '#888888';
    }
    if (!normalized.dropdownBgColor) {
        normalized.dropdownBgColor = normalized.blurTintColor || normalized.chatTintColor || '#222222';
    }
    return normalized;
}

// ========== COLOR HELPERS ==========
function simpleColor(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim().toLowerCase();
    const hex = text.match(/^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/);
    if (hex) {
        const h = hex[1].length < 5 ? Array.from(hex[1], c => c + c).join('') : hex[1];
        return { color: '#' + h.slice(0, 6), alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
    }
    const rgb = text.match(/^rgba?\(([^()]*)\)$/), srgb = text.match(/^color\(srgb\s+([^()]*)\)$/);
    if (!rgb && !srgb) return null;
    const body = (rgb?.[1] || srgb[1]).trim();
    let parts;
    if (body.includes(',')) {
        if (srgb || body.includes('/')) return null;
        parts = body.split(',').map(p => p.trim());
    } else {
        const groups = body.split('/');
        if (groups.length > 2) return null;
        parts = groups[0].trim().split(/\s+/);
        if (parts.length !== 3) return null;
        if (groups.length === 2) parts.push(groups[1].trim());
    }
    if ((parts.length !== 3 && parts.length !== 4) || parts.some(p => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/.test(p))) return null;
    const number = (p, scale) => p.endsWith('%') ? parseFloat(p) * scale / 100 : parseFloat(p) * (srgb ? scale : 1);
    const channels = parts.slice(0, 3).map(p => Math.max(0, Math.min(255, Math.round(number(p, 255)))));
    const alpha = parts.length === 4 ? Math.max(0, Math.min(1, parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1))) : 1;
    return { color: '#' + channels.map(n => n.toString(16).padStart(2, '0')).join(''), alpha };
}
let colorProbe = null;
function resolveColor(color) {
    if (!colorProbe?.isConnected) {
        colorProbe = document.createElement('span');
        colorProbe.setAttribute('aria-hidden', 'true');
        colorProbe.style.cssText = 'position:fixed!important;width:0!important;height:0!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important;contain:strict!important;';
        document.body.appendChild(colorProbe);
    }
    const probe = colorProbe;
    probe.style.removeProperty('color');
    probe.style.setProperty('color', color, 'important');
    if (!probe.style.color) return '';
    return getComputedStyle(probe).color;
}
function toHex(color, fallback = '#888888') {
    const simple = simpleColor(color); if (simple) return simple.color;
    try {
        const resolved = resolveColor(color);
        const rgb = resolved.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
        const srgb = resolved.match(/^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)/);
        let channels;
        if (rgb) channels = rgb.slice(1, 4).map(Number);
        else if (srgb) channels = srgb.slice(1, 4).map(n => Number(n) * 255);
        else if (resolved && !/var\(|color-mix\(/.test(resolved)) {
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) { ctx.fillStyle = resolved; ctx.fillRect(0, 0, 1, 1); channels = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3); }
        }
        if (channels) return '#' + channels.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
    } catch {}
    return fallback;
}
function readVariableColor(v) {
    const style = getComputedStyle(document.documentElement);
    const raw = v.key === 'macShadow' || v.key === 'macAccentShadow' ? '' : style.getPropertyValue(v.css).trim();
    return toHex(raw || (v.source && style.getPropertyValue(v.source).trim()) || v.fallback || '#888888');
}
function hexToHSL(hex) {
    const h = hex.replace('#',''); let r=parseInt(h.slice(0,2),16)/255, g=parseInt(h.slice(2,4),16)/255, b=parseInt(h.slice(4,6),16)/255;
    const mx=Math.max(r,g,b), mn=Math.min(r,g,b); let hu=0, sa=0, li=(mx+mn)/2;
    if (mx!==mn) { const d=mx-mn; sa = li>0.5?d/(2-mx-mn):d/(mx+mn);
        if(mx===r)hu=((g-b)/d+(g<b?6:0))/6; else if(mx===g)hu=((b-r)/d+2)/6; else hu=((r-g)/d+4)/6; }
    return {h:hu*360,s:sa*100,l:li*100};
}
function hslToHex(h,sat,l) {
    h=((h%360)+360)%360; sat=Math.max(0,Math.min(100,sat))/100; l=Math.max(0,Math.min(100,l))/100;
    const a=sat*Math.min(l,1-l), f=n=>{const k=(n+h/30)%12;return Math.round((l-a*Math.max(Math.min(k-3,9-k,1),-1))*255).toString(16).padStart(2,'0');};
    return `#${f(0)}${f(8)}${f(4)}`;
}
function luminance(hex) { const h=hex.replace('#',''); return 0.299*parseInt(h.slice(0,2),16)+0.587*parseInt(h.slice(2,4),16)+0.114*parseInt(h.slice(4,6),16); }
function relLum(hex) {
    const h=hex.replace('#',''), f=i=>{let c=parseInt(h.slice(i,i+2),16)/255; return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4);};
    return 0.2126*f(0)+0.7152*f(2)+0.0722*f(4);
}
function contrast(a,b) { const l1=relLum(a),l2=relLum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
function contrastText(background) {
    const hex = toHex(background);
    return contrast('#000000', hex) >= contrast('#ffffff', hex) ? '#000000' : '#ffffff';
}
function ensureContrast(colors) {
    const vars=getVars(), bk=vars.filter(v=>v.tint).map(v=>v.key), fg=vars.filter(v=>!v.tint && !v.decorative && v.role !== 'accent').map(v=>v.key);
    const bgKey=bk.find(k=>colors[k])||bk[0], bg=colors[bgKey]; if(!bg) return colors;
    const fixed={...colors}, bgHex=toHex(bg), bgLum=luminance(bgHex);
    for(const fk of fg){ if(!fixed[fk])continue; let hex=toHex(fixed[fk]),r=contrast(hex,bgHex);
        if(r>=4.5)continue; const hsl=hexToHSL(hex), dir=bgLum<128?1:-1; let i=0;
        while(r<4.5&&i<30){hsl.l=Math.max(0,Math.min(100,hsl.l+dir*3));hex=hslToHex(hsl.h,hsl.s,hsl.l);r=contrast(hex,bgHex);i++;}
        fixed[fk]=hex;} return fixed;
}

// ========== IMAGE EXTRACTION ==========
function extractFromImage(file) {
    return new Promise((res,rej)=>{
        const img=new Image(), url=URL.createObjectURL(file);
        img.onload=()=>{ try{ const c=document.createElement('canvas'),r=Math.min(100/img.width,100/img.height);
            c.width=Math.floor(img.width*r);c.height=Math.floor(img.height*r);
            const ctx=c.getContext('2d'); ctx.drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(url);
            const d=ctx.getImageData(0,0,c.width,c.height).data, bk={};
            for(let i=0;i<d.length;i+=4){ if(d[i+3]<128)continue;
                const r2=Math.round(d[i]/32)*32,g=Math.round(d[i+1]/32)*32,b=Math.round(d[i+2]/32)*32,k=`${r2},${g},${b}`;
                if(!bk[k])bk[k]={r:r2,g,b:b,n:0};bk[k].n++;}
            let sorted=Object.values(bk).sort((a,b)=>b.n-a.n), dist=[];
            for(const c2 of sorted){if(!dist.some(d2=>Math.abs(d2.r-c2.r)+Math.abs(d2.g-c2.g)+Math.abs(d2.b-c2.b)<60))dist.push(c2);if(dist.length>=16)break;}
            const hexes=dist.map(c2=>'#'+[c2.r,c2.g,c2.b].map(v=>Math.min(255,v).toString(16).padStart(2,'0')).join('')).sort((a,b)=>luminance(a)-luminance(b));
            res(ensureContrast(mapToVars(hexes)));
        }catch(e){rej(e);}};
        img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('이미지 로드 실패'));};img.src=url;
    });
}
function mapToVars(sorted) {
    const vars=getVars(),bg=vars.filter(v=>v.tint),fg=vars.filter(v=>!v.tint),colors={};
    while(sorted.length<vars.length){const last=sorted[sorted.length-1]||'#888',h=hexToHSL(last);sorted.push(hslToHex(h.h+20,h.s,Math.min(95,h.l+10)));}
    bg.forEach((v,i)=>{colors[v.key]=sorted[i%sorted.length];});
    const br=sorted.slice().reverse(); fg.forEach((v,i)=>{colors[v.key]=br[i%br.length];}); return colors;
}

// ========== HARMONY ==========
function genHarmony(base, type) {
    const h=HARMONY_TYPES.find(t=>t.id===type)||HARMONY_TYPES[0], b=hexToHSL(base);
    const hues=[b.h,...h.angles.map(a=>(b.h+a+360)%360)], vars=getVars(), bg=vars.filter(v=>v.tint), fg=vars.filter(v=>!v.tint), colors={};
    bg.forEach((v,i)=>{const hu=hues[i%hues.length]; colors[v.key]=hslToHex(hu,Math.max(5,b.s-10),Math.max(5,Math.min(30,b.l-10-i*5)));});
    fg.forEach((v,i)=>{const hu=hues[i%hues.length]; colors[v.key]=hslToHex(hu,Math.max(10,b.s-5+i*3),Math.min(95,b.l+20+i*8));});
    return ensureContrast(colors);
}

// ========== AI GENERATION ==========
function buildPrompt(mood, existing) {
    const vars = editableVars(), keys = vars.map(v=>`"${v.key}"`).join(', ');
    const descriptions = `Color roles: ${vars.map(v => `${v.key} = ${v.label}`).join('; ')}`;
    const palette = existing && Object.fromEntries(vars.filter(v => existing[v.key]).map(v => [v.key, existing[v.key]]));
    if(existing){return['You are a UI color palette designer.',descriptions,`Current palette:\n${JSON.stringify(palette,null,2)}`,`Modify: "${mood}"`,
        'Change only what asked. Keep cohesion.',`Return ONLY raw JSON with keys: ${keys}.`,'Hex #RRGGBB only. No rgba. No markdown.'].join('\n');}
    return['You are a UI color palette designer.',descriptions,`Mood: "${mood}"`,`Generate palette. Return ONLY raw JSON with keys: ${keys}.`,
        'Hex #RRGGBB only. No rgba.',
        'Keep text readable against backgrounds.',
        'Default to bright, light palettes unless the mood clearly implies darkness.',
        'No markdown, no explanation. JSON only.'].join('\n');
}
async function generateAI(mood, existing) {
    const target = s().selectedProfile;
    const ctx = getContext();
    const prompt = buildPrompt(mood, existing);
    let response;
    if (target) {
        if (!getProfiles().some(p => p.id === target)) throw new Error('선택한 연결 프로필을 찾을 수 없습니다. 다른 프로필을 선택해 주세요.');
        const service = await getProfileService();
        response = await service.sendRequest(target, [{ role: 'user', content: prompt }], 4096,
            { stream: false, extractData: true, includePreset: true });
    } else if (typeof ctx.generateRaw === 'function') {
        response = await ctx.generateRaw({ prompt, quietToLoud: false });
    } else if (typeof ctx.generateQuietPrompt === 'function') {
        response = await ctx.generateQuietPrompt(prompt, false, false);
    } else {
        throw new Error('현재 연결로 요청할 수 없습니다. 연결 프로필을 선택해 주세요.');
    }
    const text = typeof response === 'string' ? response : response?.content;
    if (!text) throw new Error('색상 생성 응답이 비어 있습니다.');
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('응답에서 색상 JSON을 찾을 수 없습니다.');
    const parsed = JSON.parse(match[0]);
    const colors = Object.fromEntries(editableVars().filter(v => /^#[0-9a-f]{6}$/i.test(parsed?.[v.key])).map(v => [v.key, parsed[v.key]]));
    if (!Object.keys(colors).length) throw new Error('응답에 유효한 색상이 없습니다.');
    return ensureContrast(normalizeColors(colors));
}

// ========== PRESETS ==========
function savePreset(name, colors) {
    const slot = activeSlot(), id = makeId();
    slot.presets.push({ id, name, colors: normalizeColors(colors), detachedVars: [...(slot.detachedVars || [])] });
    if (sameColors(slot.appliedColors, colors)) slot.activePresetId = id;
    save(); return id;
}
function sameColors(a, b) { return !!a && !!b && getVars().every(v => a[v.key] === b[v.key]); }
function deletePreset(id) {
    const slot = activeSlot(); slot.presets = slot.presets.filter(p => p.id !== id);
    if (slot.activePresetId === id) slot.activePresetId = null;
    save();
}
function applyPreset(id) {
    const slot = activeSlot(), preset = slot.presets.find(p => p.id === id);
    if (!preset) return;
    slot.detachedVars = [...(preset.detachedVars || [])];
    injectColors(preset.colors); slot.activePresetId = id; save();
}
function exportPresets() {
    const slot = activeSlot();
    const data = { format: 'moodlight-slot', version: 2, slot: { name: slot.name, theme: slot.theme, customVars: slot.customVars, disabledVars: slot.disabledVars, presets: slot.presets },
        diagnostics: { lastApply: lastApplicationReport, current: applicationReport(slot.appliedColors, true), hasAppliedColors: !!slot.appliedColors, draftColors: currentColors } };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'moodlight-slot.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function importPresets(file) {
    const slot = activeSlot();
    const data = JSON.parse(await file.text());
    const imported = Array.isArray(data) ? data : data?.format === 'moodlight-slot' && [1, 2].includes(data.version) ? data.slot?.presets : null;
    if (!Array.isArray(imported)) throw new Error('무드등 프리셋 또는 슬롯 파일을 선택해 주세요.');
    if (!Array.isArray(data) && data.slot.theme !== slot.theme) throw new Error('파일과 같은 종류의 테마 슬롯을 선택해 주세요.');
    const keyMap = new Map();
    if (!Array.isArray(data)) {
        const defaults = slot.theme === 'imported' ? [] : DEFAULT_VARS.filter(v => !v.theme || v.theme === slot.theme);
        for (const v of data.slot.customVars || []) {
            if (!v || !/^--[a-zA-Z_][a-zA-Z0-9_-]*$/.test(v.css) || typeof v.key !== 'string') continue;
            let target = [...defaults, ...slot.customVars].find(d => d.css === v.css);
            if (!target) {
                target = { key: `custom_${makeId().replaceAll('-', '')}`, css: v.css, label: String(v.label || v.css) };
                if (Number.isFinite(v.fixedAlpha) && v.fixedAlpha >= 0 && v.fixedAlpha <= 1) target.fixedAlpha = v.fixedAlpha;
                if (isShadowGeometry(v.shadowGeometry)) { target.shadowGeometry = v.shadowGeometry; target.decorative = true; }
                target.tint = v.tint === true;
                if (['background', 'text', 'accent'].includes(v.role)) target.role = v.role;
                if (isColorLink(v.sourceValue)) target.sourceValue = v.sourceValue;
                slot.customVars.push(target);
                if (data.slot.disabledVars?.includes(v.css)) slot.disabledVars.push(v.css);
            }
            keyMap.set(v.key, target.key);
        }
        if (Array.isArray(data.slot.disabledVars)) {
            slot.disabledVars = getVars().filter(v => data.slot.disabledVars.includes(v.css)).map(v => v.css);
        }
    }
    let count = 0;
    for (const preset of imported) {
        if (!preset?.colors || typeof preset.colors !== 'object') continue;
        const colors = Object.fromEntries(Object.entries(preset.colors).filter(([, value]) => /^#[0-9a-f]{6}$/i.test(value)).map(([key, value]) => [keyMap.get(key) || key, value]));
        if (!Object.keys(colors).length) continue;
        const detachedVars = getVars().filter(v => Array.isArray(preset.detachedVars) && preset.detachedVars.includes(v.css)).map(v => v.css);
        slot.presets.push({ id: makeId(), name: String(preset.name || '무제'), colors: normalizeColors(colors), detachedVars }); count++;
    }
    renderInjection(slot.appliedColors, slot.appliedDetachedVars || []); save(); return count;
}

// ========== THEME FILES ==========
const parsedColorCache = new Map();
function parseThemeColor(value) {
    if (typeof value !== 'string' || /(?:url|var|env|light-dark)\s*\(|currentcolor|\b(?:inherit|initial|unset|revert(?:-layer)?)\b|[;{}@]/i.test(value)) return null;
    const simple = simpleColor(value); if (simple) return simple;
    if (parsedColorCache.has(value)) return parsedColorCache.get(value);
    const resolved = resolveColor(value);
    if (!resolved || /var\(|color-mix\(/.test(resolved)) return null;
    const match = resolved.match(/(?:,|\/)\s*([\d.]+)(%)?\s*\)$/);
    const alpha = (/^rgba\(/.test(resolved) || resolved.includes('/')) && match ? Number(match[1]) / (match[2] ? 100 : 1) : 1;
    const color = toHex(resolved, null);
    const result = color ? { color, alpha } : null;
    if (parsedColorCache.size >= 512) parsedColorCache.delete(parsedColorCache.keys().next().value);
    parsedColorCache.set(value, result);
    return result;
}
function analyzeThemeFile(data) { return analyzeTheme(data, parseThemeColor, DEFAULT_VARS); }
function analyzeSlotFile(data) {
    if (data?.format === 'moodlight-slot') throw new Error('이 파일은 저장한 슬롯입니다. 프리셋 옆 ↓ 가져오기를 사용해 주세요.');
    if (data?.format || data?.variables || Array.isArray(data) || (data && Object.keys(data).length && Object.keys(data).every(key => key.startsWith('--')))) {
        return analyzeVariableFile(data, parseThemeColor, DEFAULT_VARS);
    }
    return analyzeThemeFile(data);
}
function analyzeCurrentTheme() {
    const settings = getContext().powerUserSettings || {};
    const custom_css = document.getElementById('custom-style')?.textContent ?? settings.custom_css ?? '';
    return analyzeThemeFile({ ...settings, name: settings.theme || '현재 테마', custom_css });
}
function createThemeSlot(analysis) {
    if (busy) return false;
    const selected = analysis.entries.filter(entry => entry.enabled !== false);
    if (!selected.length) throw new Error('색상 항목을 하나 이상 선택해 주세요.');
    const slot = makeSlot(`slot_${makeId()}`, analysis.name.trim() || '가져온 테마', 'imported');
    const colors = {};
    slot.customVars = selected.map(entry => {
        const key = `custom_${makeId().replaceAll('-', '')}`;
        colors[key] = entry.color;
        return { key, css: entry.css, label: entry.label.trim() || '추가 색상', fixedAlpha: entry.fixedAlpha,
            tint: entry.tint, description: entry.description,
            ...(['background', 'text', 'accent'].includes(entry.role) ? { role: entry.role } : {}),
            ...(isColorLink(entry.sourceValue) ? { sourceValue: entry.sourceValue } : {}),
            ...(isShadowGeometry(entry.shadowGeometry) ? { shadowGeometry: entry.shadowGeometry, decorative: true } : {}) };
    });
    slot.colors = colors;
    slot.presets.push({ id: makeId(), name: '원본 색상', colors: { ...colors }, detachedVars: [] });
    s().slots.push(slot); switchSlot(slot.id);
    return true;
}
function showThemePreview(analysis, ct) {
    const panel = ct.querySelector('.ml-theme-preview'); panel.replaceChildren(); panel.hidden = false;
    const heading = document.createElement('div'); heading.className = 'ml-theme-summary';
    heading.textContent = `색상 ${analysis.entries.length}개를 찾았습니다. 이름을 수정하거나 제외할 항목의 체크를 해제해 주세요.`;
    const name = document.createElement('input'); name.className = 'ml-input'; name.value = analysis.name;
    name.maxLength = 80; name.setAttribute('aria-label', '가져올 슬롯 이름'); name.oninput = () => { analysis.name = name.value; };
    const list = document.createElement('div'); list.className = 'ml-theme-entries';
    for (const entry of analysis.entries) {
        const row = document.createElement('div'); row.className = 'ml-theme-entry';
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = true;
        checkbox.setAttribute('aria-label', `${entry.label} 포함`); checkbox.onchange = () => { entry.enabled = checkbox.checked; };
        const dot = document.createElement('span'); dot.className = 'ml-preset-dot'; dot.style.background = entry.color;
        const label = document.createElement('input'); label.className = 'ml-input'; label.value = entry.label;
        label.maxLength = 60; label.setAttribute('aria-label', `${entry.css} 표시 이름`); label.oninput = () => { entry.label = label.value; };
        row.title = entry.css; row.append(checkbox, dot, label); list.appendChild(row);
    }
    panel.append(heading, name, list);
    if (analysis.skipped.length) {
        const details = document.createElement('details'), summary = document.createElement('summary');
        summary.textContent = `제외된 항목 ${analysis.skipped.length}개`; details.appendChild(summary);
        const skipped = document.createElement('div'); skipped.className = 'ml-theme-skipped';
        for (const item of analysis.skipped) { const line = document.createElement('div'); line.textContent = `${item.css} — ${item.reason}`; skipped.appendChild(line); }
        details.appendChild(skipped); panel.appendChild(details);
    }
    const note = document.createElement('div'); note.className = 'ml-slot-hint';
    note.textContent = '색상 설정과 공통 색상 변수를 분석합니다. 스타일에 직접 적힌 색상은 제외되며, 슬롯을 만든 뒤 적용을 눌러야 색상이 바뀝니다. 실리태번 테마 자체는 바꾸지 않습니다.';
    const actions = document.createElement('div'); actions.className = 'ml-input-row';
    const add = document.createElement('button'); add.className = 'ml-btn'; add.textContent = '슬롯 만들기';
    add.onclick = () => { try { if (createThemeSlot(analysis)) { panel.hidden = true; panel.replaceChildren(); setStatus('슬롯을 만들었습니다. 색상을 확인한 뒤 적용해 주세요.', ct); } } catch (error) { setStatus(error.message, ct); } };
    const cancel = document.createElement('button'); cancel.className = 'ml-btn'; cancel.textContent = '취소';
    cancel.onclick = () => { panel.hidden = true; panel.replaceChildren(); };
    actions.append(add, cancel); panel.append(note, actions);
}

// ========== MODAL ==========
function createModal() {
    if (modalEl) return modalEl;
    const bd = document.createElement('div');
    bd.className = 'moodlight-backdrop';
    bd.innerHTML = `
<div class="ml-modal">
  <div class="ml-header">
    <span class="ml-title">MoodLight</span>
    <div class="ml-header-actions">
      <button class="ml-icon-btn ml-vars-open" title="변수 관리">⚙</button>
      <button class="ml-close">✕</button>
    </div>
  </div>
  <div class="ml-body">
    <div class="ml-section">
      <div class="ml-slot-row"><span class="ml-field-label">테마 슬롯</span><select class="ml-slot-select ml-input" aria-label="테마 슬롯"></select><button class="ml-btn ml-slot-add-open" title="테마 슬롯 추가">+ 슬롯</button></div>
      <div class="ml-slot-tools"><button class="ml-slot-delete-open" type="button" hidden>이 슬롯 삭제</button></div>
      <div class="ml-slot-delete-row" hidden><span>이 슬롯과 저장한 프리셋을 삭제할까요?</span><button class="ml-btn ml-slot-delete-confirm" type="button">삭제</button><button class="ml-btn ml-slot-delete-cancel" type="button">취소</button></div>
      <div class="ml-slot-hint">현재 사용 중인 실리태번 테마에 맞는 슬롯을 선택해 주세요.</div>
      <div class="ml-theme-create-actions"><label class="ml-btn ml-theme-upload">테마·변수 파일로 슬롯 만들기<input class="ml-theme-file" type="file" accept=".json,application/json" style="display:none"/></label>
      <button class="ml-btn ml-theme-current" type="button">현재 테마에서 슬롯 만들기</button></div>
      <details class="ml-variable-help"><summary>공홈에서 변수 추출하기</summary><div class="ml-slot-hint">사용 중인 테마 JSON과 아래 요청문을 ChatGPT·Gemini 등에 보내 주세요. 받은 JSON 파일을 위 버튼으로 가져오면 됩니다.</div><textarea class="ml-input ml-variable-prompt" rows="7" readonly aria-label="변수 추출 요청문"></textarea><button class="ml-btn ml-prompt-copy" type="button">요청문 복사</button></details>
      <div class="ml-theme-preview" hidden></div>
      <div class="ml-slot-add-row" hidden><input class="ml-input ml-slot-name" maxlength="50" placeholder="새 슬롯 이름" aria-label="새 슬롯 이름"/><button class="ml-btn ml-slot-add">추가</button><button class="ml-btn ml-slot-cancel">취소</button></div>
      <div class="ml-profile-row"><span class="ml-field-label">연결 프로필</span><select class="ml-profile-select ml-input" aria-label="연결 프로필"></select></div>
      <div class="ml-tabs">
        <button class="ml-tab active" data-m="ai">AI 생성</button>
        <button class="ml-tab" data-m="image">이미지</button>
        <button class="ml-tab" data-m="harmony">하모니</button>
      </div>
      <div class="ml-mode" data-m="ai"><div class="ml-input-row"><input class="ml-input ml-mood" placeholder="분위기 또는 수정 지시" /><button class="ml-btn ml-gen">생성</button></div></div>
      <div class="ml-mode" data-m="image" style="display:none"><div class="ml-input-row"><label class="ml-dropzone"><input type="file" accept="image/*" style="display:none"/><span class="ml-drop-text">이미지 선택</span></label><button class="ml-btn ml-extract" disabled>추출</button></div></div>
      <div class="ml-mode" data-m="harmony" style="display:none"><div class="ml-harmony-row"><div class="ml-base-wrap"><div class="ml-base-swatch" style="background:#6C8EBF"></div><input type="color" class="ml-base-picker" value="#6C8EBF"/></div><select class="ml-harmony-select">${HARMONY_TYPES.map(h=>`<option value="${h.id}">${h.label}</option>`).join('')}</select><button class="ml-btn ml-harm-gen">생성</button></div></div>
      <div class="ml-status"></div>
      <div class="ml-colors"></div>
      <div class="ml-hex-area"><div class="ml-hex-preview"><input type="color" class="ml-hex-picker" aria-label="선택한 항목의 색상 변경" title="색상 변경"/></div><span class="ml-hex-label">-</span><input class="ml-hex-input" maxlength="7" placeholder="#000000" value=""/></div>
      <div class="ml-actions" style="display:none"><button class="ml-btn" data-a="apply">적용</button><button class="ml-btn" data-a="save">저장</button><button class="ml-btn" data-a="reset">초기화</button></div>
    </div>
    <div class="ml-section">
      <div class="ml-presets-header"><span class="ml-presets-title">프리셋</span><div class="ml-presets-tools"><button class="ml-icon-btn ml-export" title="내보내기">↑</button><label class="ml-icon-btn ml-import" title="가져오기">↓<input type="file" accept=".json" style="display:none"/></label></div></div>
      <div class="ml-preset-list"></div>
    </div>
  </div>
  <div class="ml-vars-panel">
    <div class="ml-vars-header"><button class="ml-vars-back">←</button><span class="ml-vars-title">변수 관리</span></div>
    <div class="ml-vars-body"><div class="ml-vars-list"></div><div class="ml-var-add"><input class="ml-var-css" placeholder="--변수명"/><input class="ml-var-label" placeholder="표시 이름"/><button class="ml-var-add-btn">+</button></div></div>
  </div>
</div>`;

    // Close
    bd.querySelector('.ml-close').onclick = closeModal;
    bd.onclick = e => { if (e.target === bd) closeModal(); };
    bd.addEventListener('click', e => {
        if (busy && !e.target.closest('.ml-close, .ml-vars-back') && e.target !== bd) {
            e.preventDefault(); e.stopImmediatePropagation();
        }
    }, true);

    bd.querySelector('.ml-slot-select').onchange = e => { if (!switchSlot(e.target.value)) e.target.value = s().activeSlotId; };
    const slotRow = bd.querySelector('.ml-slot-add-row'), slotName = bd.querySelector('.ml-slot-name');
    bd.querySelector('.ml-slot-add-open').onclick = () => { slotRow.hidden = false; slotName.focus(); };
    bd.querySelector('.ml-slot-cancel').onclick = () => { slotRow.hidden = true; slotName.value = ''; };
    const deleteRow = bd.querySelector('.ml-slot-delete-row');
    bd.querySelector('.ml-slot-delete-open').onclick = () => { deleteRow.hidden = false; };
    bd.querySelector('.ml-slot-delete-cancel').onclick = () => { deleteRow.hidden = true; };
    bd.querySelector('.ml-slot-delete-confirm').onclick = () => { deleteSlot(s().activeSlotId); };
    const onAddSlot = () => { if (addSlot(slotName.value)) { slotRow.hidden = true; slotName.value = ''; } };
    bd.querySelector('.ml-slot-add').onclick = onAddSlot;
    slotName.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); onAddSlot(); } };
    bindProfileSelect(bd.querySelector('.ml-profile-select'));
    bd.querySelector('.ml-theme-file').onchange = async e => {
        const file = e.target.files[0]; if (!file || busy) return;
        setBusy(true); setStatus('테마 색상을 분석하고 있습니다.', bd);
        try {
            if (file.size > 2000000) throw new Error('2MB 이하의 테마 파일을 선택해 주세요.');
            const analysis = analyzeSlotFile(JSON.parse(await file.text()));
            showThemePreview(analysis, bd); setStatus('', bd);
        } catch (error) { setStatus(`⚠ ${error.message}`, bd); }
        finally { e.target.value = ''; setBusy(false); }
    };
    bd.querySelector('.ml-theme-current').onclick = () => {
        try { showThemePreview(analyzeCurrentTheme(), bd); setStatus('현재 실리태번에 저장된 사용자 스타일에서 분석했습니다.', bd); }
        catch (error) { setStatus(`⚠ ${error.message}`, bd); }
    };
    const promptField = bd.querySelector('.ml-variable-prompt'); promptField.value = VARIABLE_FILE_PROMPT;
    bd.querySelector('.ml-prompt-copy').onclick = async () => {
        try { await navigator.clipboard.writeText(VARIABLE_FILE_PROMPT); setStatus('요청문을 복사했습니다.', bd); }
        catch { promptField.focus(); promptField.select(); setStatus('요청문을 선택했습니다. 복사 메뉴를 눌러 주세요.', bd); }
    };

    // Tabs
    bd.querySelectorAll('.ml-tab').forEach(t => t.onclick = () => {
        bd.querySelectorAll('.ml-tab').forEach(x => x.classList.remove('active')); t.classList.add('active');
        bd.querySelectorAll('.ml-mode').forEach(x => x.style.display = 'none');
        bd.querySelector(`.ml-mode[data-m="${t.dataset.m}"]`).style.display = '';
    });

    // AI
    const mood = bd.querySelector('.ml-mood'), genBtn = bd.querySelector('.ml-gen');
    async function onGen() {
        if (!mood.value.trim() || busy) return; setBusy(true);
        const ref = !!currentColors; setStatus(`<span class="ml-spinner"></span>${ref?'수정':'생성'} 중...`, bd);
        try { const c = await generateAI(mood.value.trim(), ref ? currentColors : null);
            currentColors = c; renderColors(c, bd); bd.querySelector('.ml-actions').style.display = 'flex'; setStatus('', bd); updateGenBtn();
        } catch(e) { setStatus(`⚠ ${e.message}`, bd); } finally { setBusy(false); }
    }
    genBtn.onclick = onGen;
    mood.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); onGen(); } };

    // Image
    const fileIn = bd.querySelector('.ml-dropzone input'), extBtn = bd.querySelector('.ml-extract'), dropTxt = bd.querySelector('.ml-drop-text');
    let selFile = null;
    fileIn.onchange = () => { if(fileIn.files.length){selFile=fileIn.files[0];dropTxt.textContent=selFile.name;extBtn.disabled=false;} };
    extBtn.onclick = async () => {
        if(!selFile || busy)return; setBusy(true); setStatus('<span class="ml-spinner"></span>추출 중...',bd);
        try{ const c=await extractFromImage(selFile); currentColors=c; renderColors(c,bd); bd.querySelector('.ml-actions').style.display='flex'; setStatus('',bd); updateGenBtn();
        }catch(e){setStatus(`⚠ ${e.message}`,bd);}finally{setBusy(false);}
    };

    // Harmony
    const bSwatch=bd.querySelector('.ml-base-swatch'), bPicker=bd.querySelector('.ml-base-picker');
    bPicker.oninput=()=>{bSwatch.style.background=bPicker.value;}; bSwatch.onclick=()=>bPicker.click();
    bd.querySelector('.ml-harm-gen').onclick=()=>{
        const c=genHarmony(bPicker.value,bd.querySelector('.ml-harmony-select').value);
        currentColors=c;renderColors(c,bd);bd.querySelector('.ml-actions').style.display='flex';setStatus('',bd);updateGenBtn();
    };

    // Actions
    bd.querySelector('[data-a="apply"]').onclick=()=>{if(currentColors){injectColors(currentColors);showApplicationResult(bd);}};
    bd.querySelector('[data-a="save"]').onclick=()=>{if(!currentColors)return;savePreset(mood.value.trim()||'무제',currentColors);renderPresets(bd);};
    bd.querySelector('[data-a="reset"]').onclick=()=>{clearInjection();currentColors=null;bd.querySelector('.ml-colors').innerHTML='';bd.querySelector('.ml-actions').style.display='none';renderPresets(bd);setStatus('초기화',bd);updateGenBtn();};

    // Export/Import
    bd.querySelector('.ml-export').onclick=exportPresets;
    bd.querySelector('.ml-import input').onchange=async e=>{
        const f=e.target.files[0];if(!f || busy)return;
        setBusy(true);
        try{const n=await importPresets(f);setStatus(`${n}개 가져왔습니다.`,bd);renderPresets(bd);renderVars(bd);if(currentColors)renderColors(currentColors,bd);}catch(er){setStatus(`⚠ ${er.message}`,bd);}finally{e.target.value='';setBusy(false);}
    };

    // Variable Manager
    bd.querySelector('.ml-vars-open').onclick=()=>{bd.querySelector('.ml-vars-panel').classList.add('open');renderVars(bd);};
    bd.querySelector('.ml-vars-back').onclick=()=>{bd.querySelector('.ml-vars-panel').classList.remove('open');};
    bd.querySelector('.ml-var-add-btn').onclick=()=>{
        const ci=bd.querySelector('.ml-var-add .ml-var-css'),li=bd.querySelector('.ml-var-add .ml-var-label');
        ci.setCustomValidity('');
        if(addVar(ci.value.trim(),li.value.trim())){ci.value='';li.value='';renderVars(bd);if(currentColors)renderColors(currentColors,bd);}
        else { ci.setCustomValidity('--로 시작하는 영문 변수명을 입력해 주세요. 이미 등록된 변수는 추가할 수 없습니다.'); ci.reportValidity(); }
    };

    document.documentElement.appendChild(bd);
    modalEl = bd;
    refreshSlotUI(bd); populateProfiles();
    return bd;
}

function renderColors(colors, ct) {
    const el = ct.querySelector('.ml-colors');
    const fragment = document.createDocumentFragment();
    // Older saved palettes still show newly supported controls. Reading these
    // defaults is only an editor draft; opening the modal does not apply them.
    colors = { ...colors };
    for (const v of getVars()) if (!colors[v.key]) colors[v.key] = readVariableColor(v);
    colors = linkedColors(colors);
    currentColors = colors;
    activeSlot().colors = { ...colors }; save();
    const hexPreview = ct.querySelector('.ml-hex-preview');
    const hexPicker = ct.querySelector('.ml-hex-picker');
    const hexLabel = ct.querySelector('.ml-hex-label');
    const hexInput = ct.querySelector('.ml-hex-input');

    function selectSwatch(v, swEl) {
        el.querySelectorAll('.ml-color-swatch').forEach(s => s.classList.remove('selected'));
        swEl.classList.add('selected');
        hexInput.dataset.key = v.key;
        const hex = toHex(currentColors[v.key] || '#888888');
        hexPreview.style.background = hex;
        hexPicker.value = hex;
        hexPicker.setAttribute('aria-label', `${v.label} 색상 변경`);
        hexLabel.textContent = v.label;
        hexInput.value = hex.toUpperCase();
    }

    // Keep both pickers, the hex field, and the selected swatch in sync.
    function updateColor(key, val) {
        if (!key || !currentColors || !/^#[0-9A-Fa-f]{6}$/.test(val)) return;
        const variable = getVars().find(v => v.key === key);
        const needsDetach = isColorLink(variable?.sourceValue) && !(activeSlot().detachedVars || []).includes(variable.css);
        if (currentColors[key]?.toLowerCase() === val.toLowerCase() && !needsDetach) return;
        if (isColorLink(variable?.sourceValue)) {
            activeSlot().detachedVars = [...new Set([...(activeSlot().detachedVars || []), variable.css])];
        }
        currentColors[key] = val;
        injectColors(currentColors);
        for (const sw of el.querySelectorAll('.ml-color-swatch')) {
            const color = currentColors[sw.dataset.key];
            const picker = sw.querySelector('input[type="color"]');
            if (picker.value !== color) { sw.style.background = color; picker.value = color; }
        }
        const selected = currentColors[hexInput.dataset.key];
        if (selected) {
            hexPreview.style.background = selected;
            hexPicker.value = selected;
            hexInput.value = selected.toUpperCase();
        }
    }

    hexPicker.oninput = hexPicker.onchange = () => updateColor(hexInput.dataset.key, hexPicker.value);

    // hex 입력 이벤트
    hexInput.oninput = () => {
        const key = hexInput.dataset.key;
        let val = hexInput.value.trim();
        if (!val.startsWith('#')) val = '#' + val;
        updateColor(key, val);
    };

    for (const v of getVars()) {
        const c = colors[v.key]; if (!c) continue;
        const en = isEnabled(v.css);
        const item = document.createElement('div');
        item.className = 'ml-color-item' + (en ? '' : ' disabled');

        const sw = document.createElement('div'); sw.className = 'ml-color-swatch'; sw.style.background = c;
        sw.dataset.key = v.key;
        // 스워치 클릭 → 선택 (컬러피커 대신)
        sw.onclick = (e) => { e.stopPropagation(); selectSwatch(v, sw); };

        // 컬러피커는 더블클릭/롱프레스로
        const pk = document.createElement('input'); pk.type = 'color'; pk.value = toHex(c);
        pk.oninput = pk.onchange = () => updateColor(v.key, pk.value);
        // 피커는 숨기고 더블클릭으로만 열기
        pk.style.pointerEvents = 'none';
        sw.appendChild(pk);
        sw.ondblclick = (e) => { e.stopPropagation(); pk.click(); };

        const tg = document.createElement('div'); tg.className = 'ml-color-toggle ' + (en ? 'on' : '');
        tg.textContent = en ? '✓' : '';
        tg.onclick = (e) => {
            e.stopPropagation();
            const next = !isEnabled(v.css);
            toggleVar(v.css, next);
            tg.className = 'ml-color-toggle ' + (next ? 'on' : '');
            tg.textContent = next ? '✓' : '';
            item.classList.toggle('disabled', !next);
            injectColors(currentColors);
        };
        sw.appendChild(tg);

        const lb = document.createElement('div'); lb.className = 'ml-color-label'; lb.textContent = v.label; lb.title = v.description || v.label;
        item.append(sw, lb); fragment.appendChild(item);
    }
    el.replaceChildren(fragment);

    // 첫 번째 색 자동 선택
    const firstSw = el.querySelector('.ml-color-swatch');
    const firstVar = getVars().find(v => colors[v.key]);
    if (firstSw && firstVar) selectSwatch(firstVar, firstSw);
}

function renderPresets(ct) {
    const el = ct.querySelector('.ml-preset-list'), presets = activeSlot().presets, aid = activeSlot().activePresetId;
    if (!presets.length) { el.innerHTML = '<div class="ml-empty">프리셋 없음</div>'; return; }
    el.innerHTML = '';
    for (const p of presets) {
        const active = p.id === aid && sameColors(activeSlot().appliedColors, p.colors), item = document.createElement('div');
        item.className = 'ml-preset' + (active ? ' active' : '');

        const sw = document.createElement('div'); sw.className = 'ml-preset-swatches';
        for (const k of ['blurTintColor','bodyColor','userMesColor','botMesColor'])
            if(p.colors[k]){const d=document.createElement('div');d.className='ml-preset-dot';d.style.background=p.colors[k];sw.appendChild(d);}
        // 스워치 묶음 클릭 → 이 프리셋 전체 팔레트를 그리드에 로드 (적용 X, 편집용)
        sw.style.cursor='pointer';
        sw.onclick=(e)=>{
            e.stopPropagation();
            currentColors={...p.colors};
            activeSlot().detachedVars = [...(p.detachedVars || [])];
            renderColors(p.colors,ct);
            ct.querySelector('.ml-actions').style.display='flex';
            updateGenBtn();
        };

        const nm = document.createElement('span'); nm.className = 'ml-preset-name'; nm.textContent = p.name;
        nm.onclick = e => { e.stopPropagation();
            const inp = document.createElement('input'); inp.type='text'; inp.className='ml-preset-name-input'; inp.value=p.name;
            nm.replaceWith(inp); inp.focus(); inp.select();
            const commit=()=>{p.name=inp.value.trim()||p.name;save();renderPresets(ct);};
            inp.onblur=commit; inp.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();inp.blur();}if(ev.key==='Escape'){inp.value=p.name;inp.blur();}};
        };

        const ap = document.createElement('button'); ap.className='ml-preset-apply'+(active?' applied':''); ap.textContent=active?'해제':'적용';
        ap.onclick=e=>{e.stopPropagation();
            if(active){clearInjection();currentColors=null;ct.querySelector('.ml-colors').innerHTML='';ct.querySelector('.ml-actions').style.display='none';updateGenBtn();}
            else{applyPreset(p.id);currentColors={...p.colors};renderColors(p.colors,ct);ct.querySelector('.ml-actions').style.display='flex';updateGenBtn();showApplicationResult(ct);}
            renderPresets(ct);};

        const dl = document.createElement('button'); dl.className='ml-preset-del'; dl.textContent='✕';
        dl.onclick=e=>{e.stopPropagation();deletePreset(p.id);renderPresets(ct);};

        item.append(sw, nm, ap, dl); el.appendChild(item);
    }
}

function renderVars(ct) {
    const el = ct.querySelector('.ml-vars-list'); el.innerHTML = '';
    for (const v of getVars()) {
        const item = document.createElement('div'); item.className = 'ml-var-item';
        const tg = document.createElement('label'); tg.className = 'ml-var-toggle';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = isEnabled(v.css);
        cb.onchange = () => {
            toggleVar(v.css, cb.checked);
            injectColors(currentColors);
            // 생성탭 컬러 그리드도 동기화
            if (currentColors) renderColors(currentColors, ct);
        };
        const sl = document.createElement('span'); sl.className = 'ml-var-slider';
        tg.append(cb, sl);

        const info = document.createElement('div'); info.className = 'ml-var-info';
        const lb = document.createElement('div'); lb.className = 'ml-var-label'; lb.textContent = v.label;
        const cs = document.createElement('div'); cs.className = v.custom ? 'ml-var-css' : 'ml-var-description';
        cs.textContent = v.custom ? v.css : v.description || `${v.label}의 색상을 변경합니다.`;
        info.append(lb, cs);

        item.append(tg, info);
        if (v.custom) { const d = document.createElement('button'); d.className='ml-var-del'; d.textContent='✕'; d.onclick=()=>{removeVar(v.css);renderVars(ct);if(currentColors)renderColors(currentColors,ct);}; item.appendChild(d); }
        el.appendChild(item);
    }
}

function setStatus(h, ct) {
    const el = ct.querySelector('.ml-status');
    el.replaceChildren();
    const spinner = '<span class="ml-spinner"></span>';
    if (h.startsWith(spinner)) {
        const icon = document.createElement('span'); icon.className = 'ml-spinner'; el.appendChild(icon); h = h.slice(spinner.length);
    }
    el.appendChild(document.createTextNode(h));
}
function updateGenBtn() { if(!modalEl)return; const b=modalEl.querySelector('.ml-gen'); if(b)b.textContent=currentColors?'수정':'생성'; }
function openModal() { const m=createModal(); populateProfiles(); renderPresets(m); updateGenBtn(); requestAnimationFrame(()=>m.classList.add('active')); }
function closeModal() { if(modalEl)modalEl.classList.remove('active'); }

// ========== SETTINGS UI ==========
function populateProfiles() {
    const ps=getProfiles(), sv=String(s().selectedProfile || '');
    document.querySelectorAll('.ml-profile-select').forEach(el => {
        const signature = JSON.stringify([ps, sv]);
        if (el.dataset.profileSignature === signature) return;
        el.innerHTML='<option value="">현재 연결 사용</option>';
        ps.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.name;el.appendChild(o);});
        if (sv && !ps.some(p => p.id === sv)) {
            const option = document.createElement('option'); option.value = sv; option.textContent = '저장된 프로필을 찾을 수 없습니다'; el.appendChild(option);
        }
        el.value = sv;
        el.dataset.profileSignature = signature;
    });
}
function bindProfileSelect(el) {
    // Native mobile pickers may restore focus before their change event. Never
    // replace their options on focus/pointerdown: it discards the pending choice.
    const commit = () => {
        const value = el.value;
        if (value && !getProfiles().some(p => p.id === value)) return;
        s().selectedProfile = value; save();
        const signature = JSON.stringify([getProfiles(), value]);
        document.querySelectorAll('.ml-profile-select').forEach(select => {
            if (Array.from(select.options).some(option => option.value === value)) select.value = value;
            select.dataset.profileSignature = signature;
        });
    };
    el.addEventListener('input', commit);
    el.addEventListener('change', commit);
}
function createSettingsUI() {
    $('#extensions_settings2').append(`
<div id="moodlight-settings" class="inline-drawer">
  <div class="inline-drawer-toggle inline-drawer-header"><b>MoodLight</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
  <div class="inline-drawer-content">
    <label style="font-size:11px">연결 프로필</label>
    <select id="moodlight-profile-select" class="ml-profile-select" style="width:100%"></select>
    <button class="moodlight-open-btn menu_button" style="width:auto;padding:4px 12px;">MoodLight 열기</button>
  </div>
</div>`);
    populateProfiles();
    bindProfileSelect(document.getElementById('moodlight-profile-select'));
    $('#moodlight-settings .moodlight-open-btn').on('click',openModal);
    const ctx = getContext();
    for (const name of ['APP_READY', 'SETTINGS_LOADED', 'CONNECTION_PROFILE_CREATED', 'CONNECTION_PROFILE_UPDATED', 'CONNECTION_PROFILE_DELETED']) {
        if (ctx.eventTypes?.[name]) ctx.eventSource?.on(ctx.eventTypes[name], populateProfiles);
    }
}

// ========== INIT ==========
(function(){
    loadSettings(); createSettingsUI();
    const slot = activeSlot();
    currentColors = slot.colors ? { ...slot.colors } : null;
    renderInjection(slot.appliedColors, slot.appliedDetachedVars || []);
})();
