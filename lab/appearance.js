export const roles = ['root', 'chord', 'scale'];
export const roleLabels = { root: 'Chord root', chord: 'Other chord tones', scale: 'Other scale notes' };
export const finishes = { black: '#090A0C', ebony: '#151619', charcoal: '#2B2E34' };
export const appearanceKey = 'guitar-workbench.appearance.v1';
export const presets = {
    blue: { root: '#FFD052', chord: '#79B8FF', scale: '#B5C0CF' },
    purple: { root: '#FFD052', chord: '#CE9FFF', scale: '#B5C0CF' },
    turquoise: { root: '#FFD052', chord: '#59DBCA', scale: '#B5C0CF' },
};
export function defaults() {
    return { finish: 'ebony', colors: { ...presets.blue } };
}
export function isHex(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}
export function readAppearance(raw) {
    try {
        const data = JSON.parse(raw ?? 'null');
        if (data && Object.hasOwn(finishes, data.finish) && roles.every((role) => isHex(data.colors?.[role]))) {
            return { finish: data.finish, colors: Object.fromEntries(roles.map((role) => [role, data.colors[role].toUpperCase()])) };
        }
    }
    catch {
        // The stored preference may be invalid or from a different schema.
    }
    return defaults();
}
function luminance(hex) {
    const channels = [1, 3, 5].map((offset) => {
        const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
export function contrast(a, b) {
    const first = luminance(a);
    const second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
export function markerText(color) {
    return contrast(color, '#000000') >= contrast(color, '#FFFFFF') ? '#000000' : '#FFFFFF';
}
export function contrastWarnings({ finish, colors }) {
    const warnings = roles.filter((role) => contrast(colors[role], finishes[finish]) < 3)
        .map((role) => `Low contrast against the fretboard for ${roleLabels[role].toLowerCase()}.`);
    for (const [index, role] of roles.entries()) {
        for (const other of roles.slice(index + 1)) {
            if (contrast(colors[role], colors[other]) < 1.2) {
                warnings.push(`${roleLabels[role]} and ${roleLabels[other].toLowerCase()} have similar brightness.`);
            }
        }
    }
    return warnings;
}
