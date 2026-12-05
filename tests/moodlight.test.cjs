const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8').replace(/^import .*;\n/gm, '');
const clone = value => JSON.parse(JSON.stringify(value));

function boot({ settings = {}, profiles = [], theme = 'iRiver Fog Gray Highlighter', sendRequest, generateRaw } = {}) {
    const dom = new JSDOM('<html><head><style>.mes_text q { border: 0; }</style><style id="moodlight-override-style">.mes_text q { border-left: 1px solid red !important; border-right: 1px solid red !important; }</style></head><body><div id="extensions_settings2"></div><div class="mes_text"><q>대사</q></div></body></html>', { runScripts: 'outside-only', url: 'http://localhost' });
    const w = dom.window, events = new Map();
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
    w.eval('const extension_settings=window.settings;const getContext=()=>window.ctx;function saveSettingsDebounced(){}\n' + source + `
        window.api = { s, activeSlot, switchSlot, addSlot, getVars, isEnabled, toggleVar, addVar, removeVar, injectColors, clearInjection, createModal,
            generateAI, getProfiles, populateProfiles, savePreset, applyPreset, importPresets, exportPresets, setBusy, loadSettings,
            colors: () => currentColors,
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
    assert.ok(app.css().includes('border-left-color: #112233'));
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
