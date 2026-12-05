// Analyze theme data without installing its CSS, loading URLs, or calling an AI.
const THEME_COLORS = {
    main_text_color: ['--SmartThemeBodyColor', '기본 글자'],
    italics_text_color: ['--SmartThemeEmColor', '기울임 글자'],
    underline_text_color: ['--SmartThemeUnderlineColor', '밑줄·기본 강조색'],
    quote_text_color: ['--SmartThemeQuoteColor', '대사·인용문 글자'],
    blur_tint_color: ['--SmartThemeBlurTintColor', '패널 배경'],
    chat_tint_color: ['--SmartThemeChatTintColor', '채팅 배경'],
    user_mes_blur_tint_color: ['--SmartThemeUserMesBlurTintColor', '내 말풍선 배경'],
    bot_mes_blur_tint_color: ['--SmartThemeBotMesBlurTintColor', '캐릭터 말풍선 배경'],
    border_color: ['--SmartThemeBorderColor', '기본 테두리'],
    shadow_color: ['--SmartThemeShadowColor', '글자 그림자'],
};

export function isShadowGeometry(value) {
    return typeof value === 'string' && /^(?:inset\s+)?(?:0|-?(?:\d*\.)?\d+(?:px|em|rem))(?:\s+(?:0|-?(?:\d*\.)?\d+(?:px|em|rem))){1,3}$/.test(value);
}

export function isColorLink(value) {
    if (typeof value !== 'string' || value.length > 4000 || !/var\(/.test(value) || /[^\w\s#%.,+*/()\-]/.test(value)) return false;
    const functions = Array.from(value.matchAll(/([a-z-]+)\s*\(/gi), match => match[1].toLowerCase());
    return functions.every(name => ['var', 'rgb', 'rgba', 'hsl', 'hsla', 'color', 'color-mix', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'calc', 'min', 'max', 'clamp'].includes(name));
}

export function deriveThemeColors(variables, colors, detached, parseColor) {
    const values = new Map(), result = { ...colors };
    for (const v of variables) {
        if (isColorLink(v.sourceValue) && !detached.includes(v.css)) values.set(v.css, { value: v.sourceValue });
        else if (/^#[0-9a-f]{6}$/i.test(colors[v.key])) {
            const hex = colors[v.key];
            const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
            values.set(v.css, { value: Number.isFinite(v.fixedAlpha) ? `rgba(${rgb.join(',')},${v.fixedAlpha})` : hex });
        }
    }
    for (const v of variables) {
        if (!isColorLink(v.sourceValue) || detached.includes(v.css)) continue;
        try {
            const color = parseColor(resolveVariables(v.sourceValue, values, [v.css]));
            if (color) result[v.key] = color.color;
        } catch { /* Keep the last readable color if a dependency was removed. */ }
    }
    return result;
}

function rootVariables(css) {
    const values = new Map(), excluded = new Set(), stack = [];
    let start = 0, quote = '', parentheses = 0, comment = false;
    const consume = end => {
        const match = css.slice(start, end).trim().match(/^(--[\w-]+)\s*:\s*([\s\S]+)$/);
        if (!match) return;
        const root = stack.length && stack[stack.length - 1].split(',').some(selector => /^(?::root|html|body|html:root)$/.test(selector.trim()));
        const unconditional = stack.slice(0, -1).every(header => /^@layer\b/.test(header));
        if (!root || !unconditional) { excluded.add(match[1]); return; }
        const important = /!important\s*$/i.test(match[2]);
        if (values.get(match[1])?.important && !important) return;
        values.set(match[1], { value: match[2].replace(/!important\s*$/i, '').trim(), important });
    };
    // Remove comments while preserving strings and statement boundaries.
    let clean = '';
    for (let i = 0; i < css.length; i++) {
        const c = css[i], next = css[i + 1];
        if (comment) { if (c === '*' && next === '/') { comment = false; clean += ' '; i++; } continue; }
        if (quote) { clean += c; if (c === '\\') clean += css[++i] || ''; else if (c === quote) quote = ''; continue; }
        if (c === '/' && next === '*') { comment = true; i++; continue; }
        if (c === '"' || c === "'") quote = c;
        clean += c;
    }
    css = clean; quote = '';
    for (let i = 0; i < css.length; i++) {
        const c = css[i];
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === '(' || c === '[') parentheses++;
        if (c === ')' || c === ']') parentheses--;
        if (parentheses > 0) continue;
        if (c === '{') { stack.push(css.slice(start, i).trim()); start = i + 1; }
        else if (c === ';') { consume(i); start = i + 1; }
        else if (c === '}') { consume(i); stack.pop(); start = i + 1; }
    }
    return { values, excluded };
}

function resolveVariables(value, values, path = []) {
    if (path.length > 32) throw new Error('변수 참조가 너무 깊습니다.');
    if (/url\s*\(|@|[{};]/i.test(value)) throw new Error('색상 외 값');
    let output = '', offset = 0;
    while (offset < value.length) {
        const begin = value.indexOf('var(', offset);
        if (begin < 0) return output + value.slice(offset);
        output += value.slice(offset, begin);
        let depth = 1, end = begin + 4, comma = -1;
        for (; end < value.length; end++) {
            if (value[end] === '(') depth++;
            if (value[end] === ')' && --depth === 0) break;
            if (value[end] === ',' && depth === 1 && comma < 0) comma = end;
        }
        if (depth !== 0) throw new Error('닫히지 않은 변수 참조');
        const name = value.slice(begin + 4, comma < 0 ? end : comma).trim();
        if (!/^--[\w-]+$/.test(name) || path.includes(name)) throw new Error('순환하거나 잘못된 변수 참조');
        let replacement = values.get(name)?.value;
        const shade = name.match(/^--(black|white)(\d{1,3})a$/i);
        if (replacement === undefined && shade) replacement = `rgba(${shade[1].toLowerCase() === 'black' ? '0,0,0' : '255,255,255'},${Math.min(100, Number(shade[2])) / 100})`;
        if (replacement === undefined && comma >= 0) replacement = value.slice(comma + 1, end).trim();
        if (replacement === undefined) throw new Error('참조한 색상 변수가 없습니다.');
        output += resolveVariables(replacement, values, [...path, name]);
        offset = end + 1;
    }
    return output;
}

function koreanLabel(css, index) {
    const tests = [
        [/surface/i, '기본 바탕'], [/muted|utility/i, '보조 글자'], [/button.*fill|button.*bg/i, '버튼 배경'],
        [/line.*soft/i, '옅은 테두리'], [/slider.*track/i, '조절 막대 바탕'], [/slider.*thumb/i, '조절 손잡이'],
        [/quote.*fill/i, '인용문 배경'], [/code.*fill/i, '코드 배경'], [/info.*fill/i, '정보 영역 배경'],
        [/chrome.*fill/i, '상단 영역 배경'], [/accent.*overlay/i, '옅은 강조 배경'],
    ];
    return tests.find(([pattern]) => pattern.test(css))?.[1] || `추가 색상 ${index}`;
}

export function analyzeTheme(data, parseColor, knownVariables = []) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('실리태번 테마 JSON 파일을 선택해 주세요.');
    if (!Object.keys(THEME_COLORS).some(field => typeof data[field] === 'string') && typeof data.custom_css !== 'string') throw new Error('테마의 색상 설정이나 사용자 스타일을 찾을 수 없습니다.');
    const css = typeof data.custom_css === 'string' ? data.custom_css : '';
    if (css.length > 2000000) throw new Error('테마 파일이 너무 큽니다. 2MB 이하의 파일을 선택해 주세요.');
    const { values, excluded } = rootVariables(css);
    const names = new Map();
    for (const [field, [variable, label]] of Object.entries(THEME_COLORS)) {
        if (typeof data[field] === 'string') {
            // Theme settings also seed the graph used by var() and color-mix().
            if (!values.has(variable)) values.set(variable, { value: data[field] });
            names.set(variable, label);
        }
    }
    if (values.size > 300) throw new Error('색상 변수는 한 번에 300개까지 분석할 수 있습니다.');
    const entries = [], skipped = Array.from(excluded, css => ({ css, reason: '특정 화면이나 조건에서만 사용하는 변수' }));
    for (const [css, { value }] of values) {
        try {
            const resolved = resolveVariables(value, values, [css]);
            let parsed = parseColor(resolved), shadowGeometry;
            if (!parsed) {
                const shadow = resolved.match(/^((?:inset\s+)?(?:(?:0|-?(?:\d*\.)?\d+(?:px|em|rem))\s+){2,4})(.+)$/);
                if (shadow && isShadowGeometry(shadow[1].trim())) { parsed = parseColor(shadow[2]); shadowGeometry = shadow[1].trim(); }
            }
            if (!parsed || !/^#[0-9a-f]{6}$/i.test(parsed.color) || !Number.isFinite(parsed.alpha)) throw new Error('색상 외 값 또는 지원하지 않는 색상 표현');
            const known = knownVariables.find(v => v.css === css);
            const label = known?.label || names.get(css) || koreanLabel(css, entries.length + 1);
            entries.push({ css, label, color: parsed.color, fixedAlpha: Math.max(0, Math.min(1, parsed.alpha)),
                ...(isColorLink(value) && !shadowGeometry ? { sourceValue: value } : {}),
                ...(shadowGeometry ? { shadowGeometry } : {}), tint: known?.tint ?? /bg|background|fill|surface|overlay/i.test(css),
                description: known?.description || '가져온 테마의 색상입니다.' });
        } catch (error) { skipped.push({ css, reason: error.message }); }
    }
    const available = new Set(entries.map(entry => entry.css));
    for (const entry of entries) {
        if (entry.sourceValue && Array.from(entry.sourceValue.matchAll(/var\(\s*(--[\w-]+)/g), match => match[1]).some(css => !available.has(css))) delete entry.sourceValue;
    }
    if (!entries.length) throw new Error('분석할 수 있는 색상 항목이 없습니다.');
    return { name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : '가져온 테마', entries, skipped };
}
