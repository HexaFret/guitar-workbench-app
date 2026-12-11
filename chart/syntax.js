import { writtenSymbolPattern } from '../theory/chords.js';
const suffixes = new Set([
    '', 'm', 'min', 'maj', 'M', '-', 'dim', '°', 'aug', '+', '5', '6', 'm6',
    '7', 'maj7', 'M7', 'Δ7', 'm7', 'min7', 'mMaj7', 'm7b5', 'm7♭5', 'ø7', 'ø',
    'dim7', '°7', 'aug7', '+7', '7#5', '7b5', '7b9', '7#9', 'add9', 'madd9',
    '9', 'm9', 'maj9', 'M9', '11', 'm11', '13', 'm13', 'sus', 'sus2', 'sus4', '7sus4',
]);
export function writtenChord(symbol) {
    const match = writtenSymbolPattern.exec(symbol);
    if (!match || match[0] !== symbol || !suffixes.has(match[2]))
        return undefined;
    return { root: match[1], suffix: match[2], ...(match[3] ? { bass: match[3] } : {}) };
}
export function looksLikeChord(symbol) {
    return writtenChord(symbol) !== undefined || /^N\.?C\.?$/iu.test(symbol) ||
        /^[A-G](?:[#b♯♭/0-9]|sus|add|maj|min|dim|aug|m[0-9(]|\()/u.test(symbol);
}
const sectionLabel = /^(?:intro|verse|pre[ -]?chorus|chorus|bridge|outro|solo|instrumental|interlude|refrain|coda|tag|break)(?:[ \t]*\d+[a-z]?|[ \t]+[a-z])?$/iu;
export const directiveLine = /^\s*\{\s*([a-z][\w-]*)(?:\s*:\s*([^{}]*))?\s*\}\s*$/iu;
export const hashComment = /^[ \t]*#[ \t]+(.*)$/u;
export function headingLabel(line, format) {
    const label = hashComment.exec(line)?.[1] ?? /^\s*\[([^\[\]]+)\]\s*$/u.exec(line)?.[1];
    if (label !== undefined)
        return sectionLabel.test(label.trim()) ? label.trim() : undefined;
    const curly = /^\s*\{([^{}:]+)\}\s*$/u.exec(line)?.[1]?.trim();
    if (!curly || !sectionLabel.test(curly))
        return undefined;
    // Bare {chorus} is a standard ChordPro repeat directive. UG has no such directive.
    return format === 'chordpro' && repeatNames.has(curly.toLowerCase()) ? undefined : curly;
}
export function plainMetadataFields(line) {
    const first = /^[ \t]*(tuning|key|capo|title|artist)[ \t]*:/iu.exec(line);
    if (!first)
        return [];
    const name = first[1].toLowerCase();
    if (name === 'title' || name === 'artist') {
        return [{
                name, value: line.slice(first[0].length).trim(), start: first[0].search(/\S/u), end: line.trimEnd().length,
            }];
    }
    const fields = [...line.matchAll(/(?<!\S)(tuning|key|capo)[ \t]*:/giu)];
    return fields.map((field, index) => {
        const start = field.index;
        const end = start + line.slice(start, fields[index + 1]?.index ?? line.length).trimEnd().length;
        return {
            name: field[1].toLowerCase(), value: line.slice(start + field[0].length, end).trim(), start, end,
        };
    });
}
export const repeatLine = /^\s*(?:repeat\b.*|(?:[x×]\s*\d+|\d+\s*[x×]))\s*$/iu;
const starts = {
    start_of_verse: 'Verse', sov: 'Verse', start_of_chorus: 'Chorus', soc: 'Chorus',
    start_of_bridge: 'Bridge', sob: 'Bridge', start_of_tab: 'Tab', sot: 'Tab',
    start_of_grid: 'Grid', sog: 'Grid',
};
const ends = {
    end_of_verse: 'Verse', eov: 'Verse', end_of_chorus: 'Chorus', eoc: 'Chorus',
    end_of_bridge: 'Bridge', eob: 'Bridge', end_of_tab: 'Tab', eot: 'Tab',
    end_of_grid: 'Grid', eog: 'Grid',
};
export function sectionDirective(name) {
    if (Object.hasOwn(starts, name))
        return { kind: 'start', label: starts[name] };
    if (Object.hasOwn(ends, name))
        return { kind: 'end', label: ends[name] };
    return undefined;
}
export const chordProMetadata = new Set(['title', 't', 'subtitle', 'st', 'artist', 'composer', 'lyricist', 'album', 'year',
    'copyright', 'key', 'capo', 'tuning', 'tempo', 'time', 'duration', 'meta']);
export const chordProComments = new Set(['comment', 'c', 'comment_italic', 'ci', 'comment_box', 'cb']);
export const repeatNames = new Set(['repeat', 'repeat_from', 'repeat_to', 'chorus']);
