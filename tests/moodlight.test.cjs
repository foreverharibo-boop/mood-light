const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8').replace(/^import .*;\n/gm, '');
const themeSource = fs.readFileSync(path.join(__dirname, '../theme-import.js'), 'utf8').replace(/^export /gm, '');
const clone = value => JSON.parse(JSON.stringify(value));

function boot({ settings = {}, profiles = [], theme = 'iRiver Fog Gray Highlighter', themeCss, sendRequest, generateRaw } = {}) {
    const dom = new JSDOM('<html><head><style>.mes_text q { border: 0; }</style><style id="moodlight-override-style">.mes_text q { border-left: 1px solid red !important; border-right: 1px solid red !important; }</style></head><body><div id="extensions_settings2"></div><div class="mes_text"><q>대사</q></div></body></html>', { runScripts: 'outside-only', url: 'http://localhost' });
    const w = dom.window, events = new Map();
    if (themeCss) w.document.querySelector('head style').textContent = themeCss;
    w.structuredClone = structuredClone;
    w.settings = { moodlight: clone(settings), connectionManager: { profiles, selectedProfile: 'rp-profile' } };
    w.ctx = {
        extensionSettings: w.settings,
        powerUserSettings: { theme },
        ConnectionManagerRequestService: { sendRequest: sendRequest || (async () => ({ content: '{"bodyColor":"#123456"}' })) },
        generateRaw: generateRaw || (async () => '{"bodyColor":"#654321"}'),
        eventTypes: Object.fromEntries(['APP_READY', 'SETTINGS_LOADED', 'CONNECTION_PROFILE_CREATED', 'CONNECTION_PROFILE_UPDATED', 'CONNECTION_PROFILE_DELETED'].map(key => [key, key])),
        eventSource: { on: (key, callback) => events.set(key, callback) },
    };
    w.$ = selector => ({
        append: html => w.document.querySelector(selector).insertAdjacentHTML('beforeend', html),
        on: (name, fn) => w.document.querySelectorAll(selector).forEach(el => el.addEventListener(name, fn)),
    });
    w.eval('const extension_settings=window.settings;const getContext=()=>window.ctx;function saveSettingsDebounced(){}\n' + themeSource + '\n' + source + `
        window.api = { s, activeSlot, switchSlot, addSlot, getVars, isEnabled, toggleVar, addVar, removeVar, injectColors, clearInjection, createModal,
            generateAI, getProfiles, populateProfiles, savePreset, applyPreset, importPresets, exportPresets, setBusy, loadSettings, analyzeThemeFile, createThemeSlot, showThemePreview,
            colors: () => currentColors, report: () => lastApplicationReport, analyzeSlotFile, analyzeCurrentTheme, applicationReport, parseThemeColor, deleteSlot,
            draft: colors => { currentColors = colors; if (modalEl) renderColors(colors, modalEl); },
            render: () => renderColors(currentColors, modalEl) };
    `);
    const q = selector => w.document.querySelector(selector);
    return { w, api: w.api, q, events, close: () => w.close(), css: () => q('#moodlight-override-style').textContent };
}
function palette(api) { return Object.fromEntries(api.getVars().map(v => [v.key, '#123456'])); }
function change(w, el, value, type = 'input') { el.value = value; el.dispatchEvent(new w.Event(type, { bubbles: true })); }

test('legacy palettes survive migration and iRiver never receives Mac borders', () => {
    const legacy = { presets: [{ id: 'old', name: '기존', colors: { bodyColor: '#123456', iriver13hl: '#aabbcc', macHlLine: '#112233', macPromptBg: '#445566' } }], activePresetId: 'old', customVars: [{ key: 'custom', css: '--extra', label: '기존 변수' }], disabledVars: ['--SmartThemeBorderColor'] };
    const app = boot({ settings: legacy }), { api, q } = app;
    assert.equal(api.activeSlot().id, 'iriver');
    assert.deepEqual(clone(api.s().presets), legacy.presets.map(p => ({ ...p, colors: { ...p.colors, controlBgColor: '#123456', dropdownBgColor: '#222222' } })));
    assert.equal(api.s().slots.length, 2);
    assert.ok(app.css().includes('background-color: rgba(170,187,204,0.28)'));
    assert.ok(!app.css().includes('border-left'));
    assert.ok(!api.getVars().some(v => v.key === 'macHlLine'));
    assert.equal(q('.mes_text q').ownerDocument.defaultView.getComputedStyle(q('.mes_text q')).borderLeftWidth, '0px');
    api.switchSlot('macretro');
    assert.ok(api.getVars().some(v => v.key === 'macHlLine'));
    assert.ok(!api.getVars().some(v => v.key === 'iriver13hl'));
    assert.ok(app.css().includes('--accentColor:#112233'));
    assert.ok(app.css().includes('--buttonFill:#445566'));
    assert.ok(!app.css().includes('border-left'));
    assert.ok(!app.css().includes('1px solid'));
    assert.equal(app.w.getComputedStyle(q('.mes_text q')).borderLeftWidth, '0px');
    api.loadSettings(); assert.equal(api.s().slots.length, 2);
    api.activeSlot().presets[0].name = '맥에서만 수정';
    api.switchSlot('iriver'); assert.equal(api.activeSlot().presets[0].name, '기존');
    app.close();
});

test('slot state, drafts, applied colors, toggles, and custom variables remain independent after reload', () => {
    const app = boot(), { api } = app;
    api.createModal(); api.injectColors(palette(api));
    api.toggleVar('--SmartThemeBodyColor', false);
    const presetId = api.savePreset('아이리버 색', api.colors());
    api.draft({ ...api.colors(), bodyColor: '#eeeeee' });
    api.switchSlot('macretro');
    assert.equal(app.css(), ''); assert.equal(api.colors(), null); assert.equal(api.activeSlot().presets.length, 0);
    assert.equal(api.isEnabled('--SmartThemeBodyColor'), true);
    api.injectColors({ ...palette(api), bodyColor: '#abcdef' });
    api.switchSlot('iriver');
    assert.equal(api.colors().bodyColor, '#eeeeee');
    assert.equal(api.activeSlot().appliedColors.bodyColor, '#123456');
    assert.equal(api.isEnabled('--SmartThemeBodyColor'), false);
    assert.equal(api.activeSlot().presets[0].id, presetId);
    assert.ok(!app.css().includes('border-left'));
    assert.equal(api.addSlot('새 테마'), true);
    const customId = api.activeSlot().id;
    assert.ok(!api.getVars().some(v => v.theme));
    assert.equal(api.addVar('--new-accent', '새 강조색'), true);
    assert.equal(api.addVar('--new-accent', '중복'), false);
    assert.equal(api.addVar('--bad; color:red', '잘못된 변수'), false);
    api.injectColors(palette(api)); assert.ok(app.css().includes('--new-accent:'));
    const persisted = clone(api.s());
    const reloaded = boot({ settings: persisted });
    assert.equal(reloaded.api.activeSlot().id, customId);
    assert.ok(reloaded.css().includes('--new-accent:'));
    reloaded.api.removeVar('--new-accent'); assert.ok(!reloaded.css().includes('--new-accent:'));
    reloaded.api.clearInjection(); assert.equal(reloaded.css(), '');
    reloaded.api.switchSlot('iriver'); assert.equal(reloaded.api.activeSlot().presets.length, 1);
    reloaded.close(); app.close();
});

test('slot UI adds a slot and small color picker stays synchronized', () => {
    const app = boot(), { api, q, w } = app;
    api.createModal();
    assert.equal(q('.ml-slot-select').options.length, 2);
    q('.ml-slot-add-open').click(); q('.ml-slot-name').value = '나의 테마'; q('.ml-slot-add').click();
    assert.equal(api.activeSlot().name, '나의 테마');
    assert.equal(q('.ml-slot-select').options.length, 3);
    assert.equal(q('.ml-slot-add-row').hidden, true);
    api.injectColors(palette(api)); api.render();
    const picker = q('.ml-hex-picker'), input = q('.ml-hex-input');
    q('[data-key="bodyColor"]').click(); change(w, picker, '#aabbcc');
    assert.equal(input.value, '#AABBCC'); assert.equal(q('[data-key="bodyColor"] input').value, '#aabbcc');
    change(w, input, '#fefefe'); assert.equal(picker.value, '#fefefe');
    change(w, picker, '#010203', 'change'); assert.equal(api.colors().bodyColor, '#010203');
    api.setBusy(true); change(w, q('.ml-slot-select'), 'iriver', 'change');
    assert.equal(api.activeSlot().name, '나의 테마');
    api.setBusy(false); api.switchSlot('iriver'); assert.ok(!api.getVars().some(v => v.theme === 'macretro'));
    app.close();
});

test('saved profiles load without the host dropdown and refresh on create, rename, and deletion', () => {
    const app = boot(), { api, q, w, events } = app;
    api.createModal();
    assert.equal(q('#connection_profiles'), null);
    w.settings.connectionManager.profiles.push({ id: 'p1', name: '별도 연결' });
    events.get('CONNECTION_PROFILE_CREATED')();
    assert.equal(q('#moodlight-profile-select').options.length, 2);
    change(w, q('.ml-modal .ml-profile-select'), 'p1', 'change');
    assert.equal(api.s().selectedProfile, 'p1'); assert.equal(q('#moodlight-profile-select').value, 'p1');
    w.settings.connectionManager.profiles[0].name = '새 이름'; events.get('CONNECTION_PROFILE_UPDATED')();
    assert.equal(q('#moodlight-profile-select').selectedOptions[0].textContent, '새 이름');
    w.settings.connectionManager.profiles = []; events.get('CONNECTION_PROFILE_DELETED')();
    assert.equal(q('#moodlight-profile-select').value, 'p1');
    assert.match(q('#moodlight-profile-select').selectedOptions[0].textContent, /찾을 수 없습니다/);
    app.close();
});

test('selected profile requests use its service directly and never switch the RP connection', async () => {
    const calls = [], app = boot({ profiles: [{ id: 'other', name: '다른 연결' }], sendRequest: async (...args) => { calls.push(args); return { content: '{"bodyColor":"#123456","blurTintColor":"#ffffff","macHlLine":"#ffffff"}' }; } });
    app.api.s().selectedProfile = 'other';
    const result = await app.api.generateAI('차분한 색', { bodyColor: '#123456', macHlLine: '#ffffff' });
    assert.equal(calls.length, 1); assert.equal(calls[0][0], 'other');
    assert.equal(calls[0][1][0].role, 'user'); assert.ok(calls[0][1][0].content.includes('iriver13hl'));
    assert.ok(!calls[0][1][0].content.includes('macHlLine'));
    assert.equal(calls[0][3].includePreset, true); assert.equal(calls[0][3].stream, false);
    assert.equal(result.bodyColor, '#123456'); assert.equal(result.macHlLine, undefined);
    assert.equal(app.w.settings.connectionManager.selectedProfile, 'rp-profile');
    app.close();
});

test('missing or failing saved profile does not silently call the current connection', async () => {
    let rawCalls = 0, profileCalls = 0;
    const app = boot({ profiles: [{ id: 'bad', name: '오류 연결' }], sendRequest: async () => { profileCalls++; throw new Error('network failed'); }, generateRaw: async () => { rawCalls++; return '{"bodyColor":"#123456"}'; } });
    app.api.s().selectedProfile = 'missing'; await assert.rejects(app.api.generateAI('test', null), /찾을 수 없습니다/);
    app.api.s().selectedProfile = 'bad'; await assert.rejects(app.api.generateAI('test', null), /network failed/);
    assert.equal(profileCalls, 1); assert.equal(rawCalls, 0);
    app.api.s().selectedProfile = ''; await app.api.generateAI('test', null); assert.equal(rawCalls, 1);
    app.close();
});

test('slot imports preserve custom variable mappings and legacy arrays remain supported', async () => {
    const app = boot(), { api } = app;
    await api.importPresets({ text: async () => JSON.stringify([{ id: 'old', name: '기존', colors: { bodyColor: '#123456' } }]) });
    assert.equal(api.activeSlot().presets.length, 1);
    api.addSlot('다른 테마'); api.addVar('--accent', '강조');
    const key = api.getVars().find(v => v.css === '--accent').key;
    const imported = { format: 'moodlight-slot', version: 1, slot: { theme: 'custom', customVars: [{ key: 'oldKey', css: '--accent', label: '강조' }], presets: [{ name: '가져온 색', colors: { oldKey: '#abcdef' } }] } };
    await api.importPresets({ text: async () => JSON.stringify(imported) });
    assert.equal(api.activeSlot().customVars.length, 1);
    const preset = api.activeSlot().presets[0]; assert.equal(preset.colors[key], '#abcdef');
    api.applyPreset(preset.id); assert.ok(app.css().includes('--accent:#abcdef'));
    imported.slot.theme = 'iriver';
    await assert.rejects(api.importPresets({ text: async () => JSON.stringify(imported) }), /같은 종류/);
    app.close();
});

test('in-flight generation cannot overwrite another slot and controls recover on success or failure', async () => {
    let finish;
    const app = boot({ profiles: [{ id: 'other', name: '다른 연결' }], sendRequest: () => new Promise(resolve => { finish = resolve; }) });
    app.api.createModal(); app.api.s().selectedProfile = 'other'; app.q('.ml-mood').value = '맑은 색';
    const pending = app.q('.ml-gen').onclick();
    assert.equal(app.q('.ml-slot-select').disabled, true);
    assert.equal(app.api.switchSlot('macretro'), false);
    assert.equal(app.api.addSlot('생성 중 추가'), false);
    // Allow the request service resolution to finish before resolving its request.
    await Promise.resolve();
    finish({ content: '{"bodyColor":"#123456","blurTintColor":"#ffffff"}' });
    await pending;
    assert.equal(app.q('.ml-slot-select').disabled, false);
    assert.equal(app.api.activeSlot().colors.bodyColor, '#123456');
    app.api.switchSlot('macretro'); assert.equal(app.api.colors(), null);
    app.w.ctx.ConnectionManagerRequestService.sendRequest = async () => { throw new Error('<img src=x onerror=alert(1)>'); };
    app.q('.ml-mood').value = '실패 확인'; await app.q('.ml-gen').onclick();
    assert.equal(app.q('.ml-gen').disabled, false); assert.equal(app.q('.ml-slot-select').disabled, false);
    assert.equal(app.q('.ml-status img'), null); assert.match(app.q('.ml-status').textContent, /<img/);
    assert.equal(app.api.colors(), null);
    app.close();
});

test('custom slots work on HTTP hosts without crypto.randomUUID', () => {
    const app = boot(); Object.defineProperty(app.w.crypto, 'randomUUID', { value: undefined });
    assert.equal(app.api.addSlot('HTTP 슬롯'), true);
    assert.equal(app.api.addVar('--my-color', '색상'), true);
    const first = app.api.activeSlot().id; app.api.addSlot('또 다른 슬롯');
    assert.notEqual(app.api.activeSlot().id, first);
    app.close();
});

test('macRetro controls use the supplied theme variables with Korean names and preserve translucent colors and shadow geometry', () => {
    const app = boot({ theme: 'macRetro UI', themeCss: `
        :root { --utilityColor: rgba(0,0,0,0.5); --accentColorOverlay: color(srgb 0.2 0.4 0.6 / 0.05); --crimson-hover: rgba(30,60,90,0.1); }
        .mes_text q { border-left: 1px solid black; border-right: 1px solid black; }
    ` });
    const { api } = app;
    assert.equal(api.activeSlot().id, 'macretro');
    api.injectColors(palette(api));
    const names = Object.fromEntries(api.getVars().map(v => [v.css, v.label]));
    assert.equal(names['--buttonFill'], '버튼·입력칸 배경');
    assert.equal(names['--navBackgroundColor'], '상단·입력줄 배경');
    assert.equal(names['--menuBackgroundColor'], '메뉴·설정창 배경');
    assert.equal(names['--scrollBarColor'], '스크롤·조절 손잡이');
    assert.ok(app.css().includes('--utilityColor:rgba(18,52,86,0.5)'));
    assert.ok(app.css().includes('--accentColorOverlay:rgba(18,52,86,0.05)'));
    assert.ok(app.css().includes('--crimson-hover:rgba(18,52,86,0.1)'));
    assert.ok(app.css().includes('--boxShadowSubtle: 2px 2px 0px #123456'));
    assert.ok(app.css().includes('--boxShadowSubtleAlt: 2px 2px 0px #123456'));
    assert.equal(app.w.getComputedStyle(app.q('.mes_text q')).borderLeftWidth, '1px');
    for (const slot of ['macretro', 'iriver']) {
        api.switchSlot(slot); api.createModal();
        assert.ok(api.getVars().every(v => /[가-힣]/.test(v.label) && !/[a-z]/i.test(v.label)));
        assert.ok(!app.q('.ml-vars-list').textContent.includes('--'));
    }
    assert.ok(!app.css().includes('--accentColor'));
    app.close();
});

test('old palettes expose new Mac controls without applying them just by opening the editor', () => {
    const app = boot({ theme: 'macRetro UI', settings: { presets: [{ id: 'old', name: '기존', colors: { macHlLine: '#112233', macPromptBg: '#eeeeee' } }], activePresetId: 'old' }, themeCss: ':root { --accentColorOverlay: color(srgb 0.2 0.4 0.6 / 0.05); --scrollBarColor: #abcdef; }' });
    const before = app.css(); app.api.createModal();
    assert.ok(app.q('[data-key="macOverlay"]'));
    assert.ok(app.q('[data-key="macScroll"]'));
    assert.equal(app.api.colors().macOverlay, '#336699');
    assert.equal(app.api.colors().macScroll, '#abcdef');
    assert.equal(app.css(), before);
    app.close();
});

test('new built-in variables adopt existing custom colors and disabled state without duplicate controls', () => {
    const legacy = { presets: [{ id: 'p', name: '이전 색', colors: { custom_scroll: '#abcdef' } }], activePresetId: 'p', customVars: [{ key: 'custom_scroll', css: '--scrollBarColor', label: 'Scroll' }], disabledVars: ['--scrollBarColor'] };
    const app = boot({ settings: legacy, theme: 'macRetro UI' });
    assert.equal(app.api.colors().macScroll, '#abcdef');
    assert.equal(app.api.activeSlot().presets[0].colors.macScroll, '#abcdef');
    assert.equal(app.api.getVars().filter(v => v.css === '--scrollBarColor').length, 1);
    assert.equal(app.api.isEnabled('--scrollBarColor'), false);
    assert.ok(!app.css().includes('--scrollBarColor:'));
    app.api.loadSettings(); assert.equal(app.api.colors().macScroll, '#abcdef');
    app.close();
});

test('mobile profile focus return does not discard a pending selection or recreate its options', () => {
    const app = boot({ settings: { selectedProfile: 'deleted-profile' }, profiles: [{ id: 'a', name: '첫 연결' }, { id: 'b', name: '다른 연결' }] });
    app.api.createModal();
    const select = app.q('.ml-modal .ml-profile-select'), option = select.options[2];
    select.value = 'b';
    select.dispatchEvent(new app.w.Event('focus'));
    select.dispatchEvent(new app.w.Event('pointerdown'));
    assert.equal(select.value, 'b'); assert.equal(select.options[2], option);
    select.dispatchEvent(new app.w.Event('input'));
    select.dispatchEvent(new app.w.Event('change'));
    assert.equal(app.api.s().selectedProfile, 'b');
    assert.equal(app.q('#moodlight-profile-select').value, 'b');
    assert.equal(select.options[2], option);
    app.api.populateProfiles(); assert.equal(select.value, 'b');
    const reloaded = boot({ settings: clone(app.api.s()), profiles: [{ id: 'b', name: '다른 연결' }] });
    reloaded.api.createModal(); assert.equal(reloaded.q('.ml-modal .ml-profile-select').value, 'b');
    reloaded.close(); app.close();
});

test('theme analysis resolves references, skips layout and scoped declarations, and never installs uploaded CSS', () => {
    const app = boot(), before = app.css(), slots = app.api.s().slots.length;
    const data = { name: '테스트 테마', main_text_color: 'rgb(10,20,30)', border_color: '#112233', custom_css: `
        @import url(https://example.invalid/never.css);
        :root { --base: #123456; --alias: var(--base); --fallback: var(--missing, rgba(10,20,30,0.2)); --shadow: 2px 2px 0px var(--base); --size: 48px; --cycle-a: var(--cycle-b); --cycle-b: var(--cycle-a); --image: url(https://example.invalid/image); }
        .only-here { --local: red; } @media (max-width: 600px) { :root { --mobile-only: blue; } }
        body { background-image: url(https://example.invalid/never.png); }
    ` };
    const result = app.api.analyzeThemeFile(data);
    assert.equal(result.entries.find(e => e.css === '--alias').color, '#123456');
    assert.equal(result.entries.find(e => e.css === '--fallback').fixedAlpha, 0.2);
    assert.equal(result.entries.find(e => e.css === '--shadow').shadowGeometry, '2px 2px 0px');
    for (const key of ['--size', '--cycle-a', '--cycle-b', '--local', '--mobile-only', '--image']) assert.ok(result.skipped.some(e => e.css === key));
    assert.equal(app.css(), before); assert.equal(app.api.s().slots.length, slots);
    assert.equal(app.w.document.querySelector('link'), null);
    app.api.createThemeSlot(result);
    assert.equal(app.api.activeSlot().theme, 'imported'); assert.equal(app.api.activeSlot().appliedColors, null);
    assert.equal(app.api.getVars().length, result.entries.length);
    app.api.injectColors(app.api.colors());
    assert.ok(app.css().includes('2px 2px 0px #123456'));
    assert.ok(app.css().includes('rgba(10,20,30,0.2)'));
    assert.ok(!app.css().includes('url(')); assert.ok(!app.css().includes('48px'));
    const settings = clone(app.api.s()), reload = boot({ settings });
    assert.equal(reload.api.getVars().length, result.entries.length);
    assert.ok(reload.css().includes('2px 2px 0px #123456'));
    reload.close(); app.close();
});

test('theme preview permits Korean names and exclusions, creates an original-color preset, and preserves alpha on palette import', async () => {
    const app = boot(); app.api.createModal();
    const result = app.api.analyzeThemeFile({ name: '가져온 테마', main_text_color: '#112233', custom_css: ':root { --bg: rgba(100,120,140,0.3); --line: red; }' });
    app.api.showThemePreview(result, app.q('.moodlight-backdrop'));
    const row = app.q('.ml-theme-entry');
    change(app.w, row.querySelector('.ml-input'), '내 배경');
    const second = app.w.document.querySelectorAll('.ml-theme-entry')[1];
    second.querySelector('input[type="checkbox"]').checked = false;
    second.querySelector('input').dispatchEvent(new app.w.Event('change'));
    app.q('.ml-theme-preview .ml-input-row button').click();
    assert.equal(app.api.activeSlot().presets[0].name, '원본 색상');
    assert.equal(app.api.getVars().length, 2);
    assert.ok(app.api.getVars().some(v => v.label === '내 배경'));
    const exported = { format: 'moodlight-slot', version: 2, slot: clone(app.api.activeSlot()) };
    const dest = boot(); dest.api.createThemeSlot(dest.api.analyzeThemeFile({ name: '다른 테마', main_text_color: '#ffffff' }));
    await dest.api.importPresets({ text: async () => JSON.stringify(exported) });
    assert.equal(dest.api.getVars().find(v => v.css === '--bg').fixedAlpha, 0.3);
    dest.close(); app.close();
});

test('theme color mixtures and dependent aliases preserve their actual opacity', () => {
    const app = boot();
    const result = app.api.analyzeThemeFile({ name: '혼합색', border_color: '#bfc1be', custom_css: `
        :root, html { --line: color-mix(in srgb, var(--SmartThemeBorderColor) 62%, transparent 38%); --track: var(--line); --shadow: 2px 2px 0px var(--line); }
    ` });
    assert.equal(result.entries.find(e => e.css === '--track').color, '#bfc1be');
    assert.equal(result.entries.find(e => e.css === '--track').fixedAlpha, 0.62);
    app.api.createThemeSlot(result); app.api.injectColors(app.api.colors());
    assert.ok(app.css().includes('--track:var(--line)'));
    const track = app.w.document.createElement('div'); track.style.backgroundColor = 'var(--track)'; app.w.document.body.appendChild(track);
    assert.equal(app.w.getComputedStyle(track).backgroundColor, 'color(srgb 0.74902 0.756863 0.745098 / 0.62)');
    assert.ok(app.css().includes('--shadow:2px 2px 0px rgba(191,193,190,0.62)'));
    app.close();
});

test('imported parent colors update visible aliases and mixed colors; manual overrides survive presets and reload', async () => {
    const themeCss = ':root { --main: #ff5fae; --topbar: var(--main); --soft: color-mix(in srgb, var(--topbar) 50%, white); } #top-bar { background: var(--topbar) !important; }';
    const app = boot({ themeCss });
    app.api.createModal();
    app.api.createThemeSlot(app.api.analyzeThemeFile({ name: '버블껌 재현', custom_css: themeCss }));
    const slotId = app.api.activeSlot().id;
    const key = css => app.api.getVars().find(v => v.css === css).key;
    const edit = (css, color) => { app.q(`[data-key="${key(css)}"]`).click(); change(app.w, app.q('.ml-hex-picker'), color); };
    const top = app.w.document.createElement('div'); top.id = 'top-bar'; app.w.document.body.appendChild(top);
    edit('--main', '#00ff00');
    assert.equal(app.w.getComputedStyle(top).backgroundColor, 'rgb(0, 255, 0)');
    assert.equal(app.api.colors()[key('--topbar')], '#00ff00');
    assert.equal(app.api.colors()[key('--soft')], '#80ff80');
    assert.equal(app.q(`[data-key="${key('--topbar')}"] input`).value, '#00ff00');
    const linkedPreset = app.api.savePreset('연결 초록', app.api.colors());
    edit('--topbar', '#0000ff'); edit('--main', '#ff0000');
    assert.equal(app.w.getComputedStyle(top).backgroundColor, 'rgb(0, 0, 255)');
    assert.equal(app.api.colors()[key('--soft')], '#8080ff');
    const detachedPreset = app.api.savePreset('따로 파랑', app.api.colors());
    app.api.applyPreset(linkedPreset);
    assert.equal(app.w.getComputedStyle(top).backgroundColor, 'rgb(0, 255, 0)');
    app.api.applyPreset(detachedPreset);
    assert.equal(app.w.getComputedStyle(top).backgroundColor, 'rgb(0, 0, 255)');
    // Loading a linked draft must not change the detached applied palette on switching/reloading.
    app.api.activeSlot().detachedVars = [];
    app.api.draft(app.api.activeSlot().presets.find(p => p.id === linkedPreset).colors);
    app.api.switchSlot('iriver'); app.api.switchSlot(slotId);
    assert.equal(app.w.getComputedStyle(top).backgroundColor, 'rgb(0, 0, 255)');
    assert.equal(app.api.colors()[key('--topbar')], '#00ff00');
    const reload = boot({ themeCss, settings: clone(app.api.s()) });
    assert.ok(reload.css().includes('--topbar:#0000ff'));
    const dest = boot({ themeCss });
    dest.api.createThemeSlot(dest.api.analyzeThemeFile({ main_text_color: '#ffffff' }));
    await dest.api.importPresets({ text: async () => JSON.stringify({ format: 'moodlight-slot', version: 2, slot: clone(app.api.activeSlot()) }) });
    const imported = dest.api.activeSlot().presets.find(p => p.name === '따로 파랑');
    dest.api.applyPreset(imported.id);
    assert.ok(dest.css().includes('--topbar:#0000ff'));
    assert.equal(dest.api.getVars().find(v => v.css === '--soft').sourceValue, 'color-mix(in srgb, var(--topbar) 50%, white)');
    dest.close(); reload.close(); app.close();
});

test('AI edits request parent colors and preserve imported relationships without an extra request', async () => {
    let calls = 0, prompt = '';
    const app = boot({ generateRaw: async args => { calls++; prompt = args.prompt; return JSON.stringify({ [app.api.getVars().find(v => v.css === '--main').key]: '#00ff00' }); } });
    app.api.createModal();
    app.api.createThemeSlot(app.api.analyzeThemeFile({ custom_css: ':root { --main: #ff5fae; --topbar: var(--main); }' }));
    const topbar = app.api.getVars().find(v => v.css === '--topbar');
    const result = await app.api.generateAI('초록', app.api.colors());
    app.api.draft(result); app.api.injectColors(app.api.colors());
    assert.equal(app.api.colors()[topbar.key], '#00ff00');
    assert.ok(!prompt.includes(topbar.key)); assert.equal(calls, 1);
    assert.ok(app.css().includes('--topbar:var(--main)'));
    app.close();
});

test('blocked root colors fall back only when needed and release owned inline values on reset', () => {
    const app = boot({ themeCss: ':root { --main: #ff5fae; } #top-bar { background: var(--main); }' });
    app.api.createModal();
    app.api.createThemeSlot(app.api.analyzeThemeFile({ custom_css: ':root { --main: #ff5fae; --other: #ffffff; }' }));
    const key = app.api.getVars().find(v => v.css === '--main').key;
    const style = app.w.document.documentElement.style;
    style.setProperty('--main', '#ff5fae', 'important');
    app.api.injectColors({ ...app.api.colors(), [key]: '#776890' });
    assert.equal(style.getPropertyValue('--main'), '#776890');
    assert.equal(style.getPropertyValue('--other'), '');
    assert.deepEqual(clone(app.api.report().inlineFallbacks), ['--main']);
    assert.equal(app.api.report().mismatched.length, 0);
    app.q('[data-a="apply"]').click();
    assert.match(app.q('.ml-status').textContent, /변수 2개 확인/);
    app.api.clearInjection();
    assert.equal(style.getPropertyValue('--main'), '#ff5fae');
    assert.equal(style.getPropertyPriority('--main'), 'important');
    assert.equal(app.api.report(), null);
    app.close();
});

test('fallback cleanup preserves later host writes and exported diagnostics report live values', () => {
    const app = boot(); app.api.createModal();
    app.api.createThemeSlot(app.api.analyzeThemeFile({ custom_css: ':root { --main: #ff5fae; }' }));
    const key = app.api.getVars()[0].key, style = app.w.document.documentElement.style;
    style.setProperty('--main', '#ff5fae', 'important');
    app.api.injectColors({ [key]: '#776890' });
    style.setProperty('--main', '#112233', 'important');
    let exported;
    app.w.Blob = class { constructor(parts) { exported = JSON.parse(parts.join('')); } };
    app.w.URL.createObjectURL = () => 'blob:diagnostic'; app.w.URL.revokeObjectURL = () => {};
    app.w.HTMLAnchorElement.prototype.click = () => {};
    app.api.exportPresets();
    assert.equal(exported.diagnostics.current.version, '1.4.1');
    assert.deepEqual(exported.diagnostics.current.mismatched, ['--main']);
    assert.equal(exported.diagnostics.lastApply.mismatched.length, 0);
    app.api.switchSlot('iriver'); // Imported slot was added beside the two built-in slots.
    assert.equal(style.getPropertyValue('--main'), '#112233');
    assert.equal(app.api.report(), null);
    app.close();
});

test('external variable files preserve Korean labels, roles, alpha and live color links without installing CSS', async () => {
    const app = boot({ themeCss: ':root { --page: #ffffff; --main: #ff5fae; --bar: var(--main); } #top-bar { background-color:var(--bar); }' });
    app.api.createModal();
    const file = { format: 'moodlight-variables', version: 1, name: '공홈 추출', variables: [
        { css: '--page', value: '#fafafa', label: '페이지 바탕', role: 'background' },
        { css: '--main', value: '#776890', label: '주색', role: 'accent' },
        { css: '--bar', value: 'var(--main)', label: '상단 바', role: 'background' },
        { css: '--text', value: 'rgba(1,2,3,0.5)', label: '옅은 글자', role: 'text' },
    ] };
    const input = app.q('.ml-theme-file');
    Object.defineProperty(input, 'files', { value: [{ size: 500, text: async () => JSON.stringify(file) }] });
    await input.onchange({ target: input });
    app.q('.ml-theme-preview .ml-input-row button').click();
    assert.equal(app.api.activeSlot().name, '공홈 추출');
    assert.equal(app.api.getVars().find(v => v.css === '--text').fixedAlpha, 0.5);
    assert.equal(app.api.getVars().find(v => v.css === '--main').role, 'accent');
    assert.equal(app.css(), '');
    app.q('[data-a="apply"]').click();
    assert.ok(app.css().includes('--bar:var(--main)'));
    assert.ok(app.css().includes('--text:rgba(1,2,3,0.5)'));
    const dest = boot();
    dest.api.createThemeSlot(dest.api.analyzeSlotFile({ '--placeholder': '#ffffff' }));
    await dest.api.importPresets({ text: async () => JSON.stringify({ format: 'moodlight-slot', version: 2, slot: clone(app.api.activeSlot()) }) });
    assert.equal(dest.api.getVars().find(v => v.css === '--main').role, 'accent');
    assert.equal(dest.api.getVars().find(v => v.css === '--main').label, '주색');
    dest.close(); app.close();
});

test('variable dictionaries and arrays work, malformed or injected variable files cannot mutate slots', () => {
    const app = boot(), before = clone(app.api.s());
    for (const data of [ { '--main': '#abc' }, { variables: { '--main': { value: '#abc', label: '주색' } } }, [{ css: '--main', value: '#abc' }] ]) {
        assert.equal(app.api.analyzeSlotFile(data).entries[0].color, '#aabbcc');
    }
    for (const data of [
        { format: 'moodlight-variables', version: 2, variables: [] },
        { variables: [{ css: '--main;}', value: '#ffffff' }] },
        { variables: [{ css: '--main', value: 'red;}body{display:none' }] },
        { variables: [{ css: '--main', value: 'url(https://example.invalid/)' }] },
        { variables: [{ css: '--main', value: '#fff', role: 'script' }] },
        { variables: [{ css: '--main', value: '#fff' }, { css: '--main', value: '#000' }] },
        { variables: Array.from({ length: 301 }, (_, i) => ({ css: `--v${i}`, value: '#fff' })) },
        { format: 'moodlight-slot', version: 2, slot: {} },
    ]) assert.throws(() => app.api.analyzeSlotFile(data));
    assert.deepEqual(clone(app.api.s()), before);
    app.close();
});

test('current-theme analysis uses the live user stylesheet even when its name matches an older file', () => {
    const app = boot({ theme: '같은 테마 이름' }); app.api.createModal();
    app.w.ctx.powerUserSettings.custom_css = ':root { --outdated: #123456; }';
    const sheet = app.w.document.createElement('style'); sheet.id = 'custom-style';
    sheet.textContent = ':root { --actual: #fffaf4; } #top-bar { background-color: var(--actual); }'; app.w.document.head.appendChild(sheet);
    app.q('.ml-theme-current').click();
    app.q('.ml-theme-preview .ml-input-row button').click();
    assert.equal(app.api.getVars().length, 1); assert.equal(app.api.getVars()[0].css, '--actual');
    assert.equal(app.api.activeSlot().name, '같은 테마 이름'); assert.equal(app.css(), '');
    const prompt = app.q('.ml-variable-prompt').value;
    assert.match(prompt, /moodlight-variables/); assert.match(prompt, /변수명을 새로 만들거나 번역하지 마세요/);
    app.close();
});

test('diagnostics distinguish matching root variables from element rules that use unrelated fixed colors', () => {
    const app = boot(); app.api.createModal();
    const sheet = app.w.document.createElement('style'); sheet.id = 'custom-style';
    sheet.textContent = ':root { --mh-topbar:#ff5fae; } #top-bar { background-color:#fffaf4!important; color:#33284d; }';
    app.w.document.head.appendChild(sheet);
    const top = app.w.document.createElement('div'); top.id = 'top-bar'; app.w.document.body.appendChild(top);
    app.api.createThemeSlot(app.api.analyzeSlotFile({ '--mh-topbar': '#776890' }));
    app.q('[data-a="apply"]').click();
    const report = app.api.applicationReport(app.api.colors(), true);
    assert.equal(report.mismatched.length, 0);
    assert.equal(report.elementColors['#top-bar'].background, 'rgb(255, 250, 244)');
    assert.match(app.q('.ml-status').textContent, /전용 변수 참조를 찾지 못했습니다/);
    const rule = report.matchingRules.elements.find(e => e.selector === '#top-bar').rules.find(r => r.source === 'custom-style');
    assert.equal(rule.declarations['background-color'].value, 'rgb(255, 250, 244)');
    assert.equal(rule.declarations['background-color'].priority, 'important');
    app.close();
});

test('ordinary palette edits verify colors without adding temporary elements or rereading every color through DOM', () => {
    const app = boot(); app.api.createModal();
    const variables = Array.from({ length: 55 }, (_, i) => ({ css: `--color${i}`, value: '#776890' }));
    app.api.createThemeSlot(app.api.analyzeSlotFile({ variables }));
    app.api.injectColors(app.api.colors());
    let reads = 0;
    const real = app.w.getComputedStyle.bind(app.w); app.w.getComputedStyle = (...args) => { reads++; return real(...args); };
    const observer = new app.w.MutationObserver(() => {}); observer.observe(app.w.document.body, { childList: true, subtree: true });
    app.api.injectColors({ ...app.api.colors(), [app.api.getVars()[0].key]: '#0088ff' });
    assert.ok(reads < 15, `computed style reads: ${reads}`);
    assert.equal(observer.takeRecords().filter(record => [...record.addedNodes].some(node => node.tagName === 'SPAN')).length, 0);
    observer.disconnect();
    assert.equal(app.api.report().mismatched.length, 0);
    app.close();
});

test('fast color parsing preserves alpha and percentage channels and rejects malformed syntax', () => {
    const app = boot();
    for (const [input, color, alpha] of [ ['#abcd', '#aabbcc', 221 / 255], ['rgb(100% 0% 50% / 25%)', '#ff0080', 0.25], ['rgba(1, 2, 3, .4)', '#010203', 0.4], ['color(srgb 1 .5 0 / .2)', '#ff8000', 0.2] ]) {
        const actual = app.api.parseThemeColor(input);
        assert.equal(actual.color, color); assert.ok(Math.abs(actual.alpha - alpha) < 0.0001);
    }
    for (const input of ['rgb(1 2 3 .4)', 'rgb(1, 2 / 3)', 'rgb(1, 2, 3, 4, 5)', 'inherit', 'initial', 'var(--x)']) assert.equal(app.api.parseThemeColor(input), null, input);
    app.close();
});

test('custom slot deletion requires the UI confirmation and preserves other slots, colors and presets', () => {
    const app = boot(); app.api.createModal();
    assert.equal(app.q('.ml-slot-delete-open').hidden, true);
    assert.equal(app.api.deleteSlot('iriver'), false);
    app.api.injectColors(palette(app.api)); const id = app.api.savePreset('보존할 색', app.api.colors());
    const before = clone(app.api.activeSlot());
    app.api.addSlot('삭제할 슬롯'); const removedId = app.api.activeSlot().id;
    app.api.injectColors(palette(app.api)); app.api.savePreset('지워질 색', app.api.colors());
    app.q('.ml-slot-delete-open').click();
    assert.equal(app.q('.ml-slot-delete-row').hidden, false);
    app.q('.ml-slot-delete-cancel').click();
    assert.equal(app.api.activeSlot().id, removedId);
    app.q('.ml-slot-delete-open').click(); app.q('.ml-slot-delete-confirm').click();
    assert.ok(!app.api.s().slots.some(slot => slot.id === removedId));
    app.api.switchSlot('iriver');
    assert.equal(app.api.activeSlot().presets[0].id, id);
    assert.deepEqual(clone(app.api.activeSlot().appliedColors), before.appliedColors);
    const reload = boot({ settings: clone(app.api.s()) });
    assert.ok(!reload.api.s().slots.some(slot => slot.id === removedId));
    reload.close(); app.close();
});

test('slot switching leaves the hidden variable manager unbuilt until opened', () => {
    const app = boot(); app.api.createModal();
    app.api.addSlot('새 슬롯');
    assert.equal(app.q('.ml-vars-list').childElementCount, 0);
    app.q('.ml-vars-open').click();
    assert.equal(app.q('.ml-vars-list').childElementCount, app.api.getVars().length);
    app.close();
});
