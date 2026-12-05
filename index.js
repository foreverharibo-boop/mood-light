// MoodLight v2 — AI-powered theme color override for SillyTavern
import { extension_settings, getContext } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';

const EXT = 'moodlight';
const STYLE_ID = 'moodlight-override-style';

const DEFAULT_VARS = [
    { key: 'bodyColor',     css: '--SmartThemeBodyColor',            label: '서술텍스트' },
    { key: 'blurTintColor', css: '--SmartThemeBlurTintColor',        label: '패널 배경',  tint: true },
    { key: 'borderColor',   css: '--SmartThemeBorderColor',          label: '테두리' },
    { key: 'chatTintColor', css: '--SmartThemeChatTintColor',        label: '채팅 배경',   tint: true },
    { key: 'userMesColor',  css: '--SmartThemeUserMesBlurTintColor', label: '사용자 말풍선',   tint: true },
    { key: 'botMesColor',   css: '--SmartThemeBotMesBlurTintColor',  label: '캐릭터 말풍선',    tint: true },
    { key: 'quoteColor',    css: '--SmartThemeQuoteColor',           label: '인용문' },
    { key: 'emColor',       css: '--SmartThemeEmColor',              label: '기울임' },
    { key: 'controlBgColor',  css: '--moodlight-control-bg',          label: '체크박스 배경색',  tint: true, direct: true },
    { key: 'dropdownBgColor', css: '--moodlight-dropdown-bg',         label: '선택목록_pc전용', tint: true, direct: true },
    { key: 'iriver13hl',   css: '--iriver13-hl',    label: '하이라이터',       direct: true, theme: 'iriver' },
    { key: 'iriver13dlg',  css: '--iriver13-dlg',   label: '대사색',        direct: true, theme: 'iriver' },
    { key: 'macHlLine',    css: '--accentColor',    label: '대사 양옆 선 색상',  direct: true, theme: 'macretro' },
    { key: 'macPromptBg',  css: '--buttonFill',      label: '프롬프트 배경', direct: true, theme: 'macretro' },
    { key: 'iriverIcon',   css: '--iriver-muted',   label: '아이콘',           direct: true, theme: 'iriver' },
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

    // MAC-HL 좌우 선 (대사 감싸는 ㅣ ㅣ 선)
    macHlLine: (hex) => `.mes_text q { border-left-color: ${hex} !important; border-right-color: ${hex} !important; }`,

    // MAC 프롬프트 항목 배경
    macPromptBg: (hex) => `#completion_prompt_manager #completion_prompt_manager_list li.completion_prompt_manager_prompt { background-color: ${hex} !important; }`,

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
            slot.customVars = structuredClone(s.customVars || []).filter(v => !DEFAULT_VARS.some(d => d.css === v.css));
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
}
function s() { return extension_settings[EXT]; }
function save() { saveSettingsDebounced(); }

// ========== THEME SLOTS ==========
function makeSlot(id, name, theme = 'custom') {
    return { id, name, theme, customVars: [], disabledVars: [], presets: [], activePresetId: null, colors: null, appliedColors: null };
}
function makeId() { return globalThis.crypto?.randomUUID?.() || `ml_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`; }
function activeSlot() { return s().slots.find(slot => slot.id === s().activeSlotId); }
function switchSlot(id) {
    if (busy || !s().slots.some(slot => slot.id === id)) return false;
    activeSlot().colors = currentColors ? { ...currentColors } : null;
    s().activeSlotId = id;
    currentColors = activeSlot().colors ? { ...activeSlot().colors } : null;
    for (const key of Object.keys(_alphaCache)) delete _alphaCache[key];
    renderInjection(activeSlot().appliedColors);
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
function refreshSlotUI(ct) {
    const select = ct.querySelector('.ml-slot-select');
    select.replaceChildren();
    for (const slot of s().slots) {
        const option = document.createElement('option');
        option.value = slot.id; option.textContent = slot.name; select.appendChild(option);
    }
    select.value = s().activeSlotId;
    ct.querySelector('.ml-vars-title').textContent = `${activeSlot().name} · 변수 관리`;
    ct.querySelector('.ml-mood').value = '';
    if (currentColors) renderColors(currentColors, ct);
    else ct.querySelector('.ml-colors').replaceChildren();
    ct.querySelector('.ml-actions').style.display = currentColors ? 'flex' : 'none';
    renderPresets(ct); renderVars(ct); setStatus('', ct); updateGenBtn();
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
    return [...DEFAULT_VARS.filter(v => !v.theme || v.theme === slot.theme), ...(slot.customVars || []).map(v => ({ ...v, custom: true }))];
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
    renderInjection(d.appliedColors); save();
}

// ========== CONNECTION ==========
function getProfiles() {
    const profiles = getContext().extensionSettings?.connectionManager?.profiles || extension_settings.connectionManager?.profiles || [];
    return profiles.filter(p => p?.id).map(p => ({ id: p.id, name: p.name || p.id }));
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
    if (!el) { el = document.createElement('style'); el.id = STYLE_ID; document.documentElement.appendChild(el); }
    return el;
}
const _alphaCache = {};
function readAlpha(css) {
    if (_alphaCache[css] !== undefined) return _alphaCache[css];
    const el = document.getElementById(STYLE_ID), bk = el?.textContent || '';
    if (el) el.textContent = '';
    const raw = getComputedStyle(document.documentElement).getPropertyValue(css).trim();
    if (el) el.textContent = bk;
    const m = raw.match(/rgba?\([\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)\)/);
    const val = m ? parseFloat(m[1]) : 1;
    _alphaCache[css] = val;
    return val;
}
function hexToRgba(hex, a) {
    const h = hex.replace('#','');
    return `rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`;
}
function processColor(v, c) { const hex = toHex(c); if (!v.tint) return hex; const a = readAlpha(v.css); return a >= 1 ? hex : hexToRgba(hex, a); }
function renderInjection(colors) {
    if (!colors) { getStyleEl().textContent = ''; return; }
    colors = normalizeColors(colors);
    const vars = getVars();
    const varLines = vars.filter(v => colors[v.key] && isEnabled(v.css) && !v.direct)
        .map(v => `${v.css}:${processColor(v, colors[v.key])} !important;`);
    const directLines = vars.filter(v => colors[v.key] && isEnabled(v.css) && v.direct && DIRECT_RULES[v.key])
        .map(v => DIRECT_RULES[v.key](toHex(colors[v.key])));

    let css = '';
    if (varLines.length) css += `:root{${varLines.join('')}}\n`;
    if (directLines.length) css += directLines.join('\n');
    getStyleEl().textContent = css;
}
function injectColors(colors) {
    renderInjection(colors);
    if (!colors) return;
    colors = normalizeColors(colors);
    currentColors = { ...colors };
    activeSlot().colors = { ...colors };
    activeSlot().appliedColors = { ...colors };
    save();
}
function clearInjection() {
    const el = document.getElementById(STYLE_ID); if (el) el.textContent = '';
    currentColors = null; activeSlot().activePresetId = null;
    activeSlot().colors = null; activeSlot().appliedColors = null; save();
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
function toHex(c) {
    try { const t = document.createElement('div'); t.style.color = c; document.body.appendChild(t);
        const m = getComputedStyle(t).color.match(/\d+/g); document.body.removeChild(t);
        if (m) return '#' + m.slice(0,3).map(x => Number(x).toString(16).padStart(2,'0')).join('');
    } catch {} return '#888888';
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
    const vars=getVars(), bk=vars.filter(v=>v.tint).map(v=>v.key), fg=vars.filter(v=>!v.tint).map(v=>v.key);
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
    const vars = getVars(), keys = vars.map(v=>`"${v.key}"`).join(', ');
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
    const colors = Object.fromEntries(getVars().filter(v => /^#[0-9a-f]{6}$/i.test(parsed?.[v.key])).map(v => [v.key, parsed[v.key]]));
    if (!Object.keys(colors).length) throw new Error('응답에 유효한 색상이 없습니다.');
    return ensureContrast(normalizeColors(colors));
}

// ========== PRESETS ==========
function savePreset(name, colors) {
    const slot = activeSlot(), id = makeId();
    slot.presets.push({ id, name, colors: normalizeColors(colors) });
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
    injectColors(preset.colors); slot.activePresetId = id; save();
}
function exportPresets() {
    const slot = activeSlot();
    const data = { format: 'moodlight-slot', version: 1, slot: { name: slot.name, theme: slot.theme, customVars: slot.customVars, disabledVars: slot.disabledVars, presets: slot.presets } };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'moodlight-slot.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function importPresets(file) {
    const slot = activeSlot();
    const data = JSON.parse(await file.text());
    const imported = Array.isArray(data) ? data : data?.format === 'moodlight-slot' && data.version === 1 ? data.slot?.presets : null;
    if (!Array.isArray(imported)) throw new Error('무드등 프리셋 또는 슬롯 파일을 선택해 주세요.');
    if (!Array.isArray(data) && data.slot.theme !== slot.theme) throw new Error('파일과 같은 종류의 테마 슬롯을 선택해 주세요.');
    const keyMap = new Map();
    if (!Array.isArray(data)) {
        const defaults = DEFAULT_VARS.filter(v => !v.theme || v.theme === slot.theme);
        for (const v of data.slot.customVars || []) {
            if (!v || !/^--[a-zA-Z_][a-zA-Z0-9_-]*$/.test(v.css) || typeof v.key !== 'string') continue;
            let target = [...defaults, ...slot.customVars].find(d => d.css === v.css);
            if (!target) {
                target = { key: `custom_${makeId().replaceAll('-', '')}`, css: v.css, label: String(v.label || v.css) };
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
        slot.presets.push({ id: makeId(), name: String(preset.name || '무제'), colors: normalizeColors(colors) }); count++;
    }
    renderInjection(slot.appliedColors); save(); return count;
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
      <div class="ml-slot-hint">현재 사용 중인 실리태번 테마에 맞는 슬롯을 선택해 주세요.</div>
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
    <div class="ml-vars-body"><div class="ml-vars-list"></div><div class="ml-var-add"><input class="ml-var-css" placeholder="--CSS변수명"/><input class="ml-var-label" placeholder="라벨"/><button class="ml-var-add-btn">+</button></div></div>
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
    const onAddSlot = () => { if (addSlot(slotName.value)) { slotRow.hidden = true; slotName.value = ''; } };
    bd.querySelector('.ml-slot-add').onclick = onAddSlot;
    slotName.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); onAddSlot(); } };
    bindProfileSelect(bd.querySelector('.ml-profile-select'));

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
    bd.querySelector('[data-a="apply"]').onclick=()=>{if(currentColors)injectColors(currentColors);};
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
    const el = ct.querySelector('.ml-colors'); el.innerHTML = '';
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
        currentColors[key] = val;
        const sw = Array.from(el.querySelectorAll('.ml-color-swatch')).find(sw => sw.dataset.key === key);
        if (sw) {
            sw.style.background = val;
            sw.querySelector('input[type="color"]').value = val;
        }
        if (hexInput.dataset.key === key) {
            hexPreview.style.background = val;
            hexPicker.value = val;
            hexInput.value = val.toUpperCase();
        }
        injectColors(currentColors);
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

        const lb = document.createElement('div'); lb.className = 'ml-color-label'; lb.textContent = v.label;
        item.append(sw, lb); el.appendChild(item);
    }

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
            else{applyPreset(p.id);currentColors={...p.colors};renderColors(p.colors,ct);ct.querySelector('.ml-actions').style.display='flex';updateGenBtn();}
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
        const cs = document.createElement('div'); cs.className = 'ml-var-css'; cs.textContent = v.css;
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
    const ps=getProfiles(), sv=s().selectedProfile;
    document.querySelectorAll('.ml-profile-select').forEach(el => {
        el.innerHTML='<option value="">현재 연결 사용</option>';
        ps.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.name;el.appendChild(o);});
        if (sv && !ps.some(p => p.id === sv)) {
            const option = document.createElement('option'); option.value = sv; option.textContent = '저장된 프로필을 찾을 수 없습니다'; el.appendChild(option);
        }
        el.value = sv;
    });
}
function bindProfileSelect(el) {
    el.onchange = () => { s().selectedProfile = el.value; save(); populateProfiles(); };
    el.addEventListener('focus', populateProfiles);
    el.addEventListener('pointerdown', populateProfiles);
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
    renderInjection(slot.appliedColors);
})();
