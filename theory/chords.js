import { chordInterval } from './harmony.js';
import { formatNote, parseNote, spellAbove, toPitchClass, writtenPitch } from './pitch.js';
const major = [[1, 0], [3, 4], [5, 7]];
const minor = [[1, 0], [3, 3], [5, 7]];
const diminished = [[1, 0], [3, 3], [5, 6]];
const augmented = [[1, 0], [3, 4], [5, 8]];
function definition(aliases, quality, formula) {
    return { aliases, quality, formula };
}
export const chordVocabulary = [
    definition(['', 'maj', 'M'], 'major', major),
    definition(['m', 'min', '-'], 'minor', minor),
    definition(['dim', '°'], 'diminished', diminished),
    definition(['aug', '+'], 'augmented', augmented),
    definition(['5'], 'power', [[1, 0], [5, 7]]),
    definition(['sus2'], 'suspended', [[1, 0], [2, 2], [5, 7]]),
    definition(['sus4', 'sus'], 'suspended', [[1, 0], [4, 5], [5, 7]]),
    definition(['7sus4', '7sus'], 'suspended', [[1, 0], [4, 5], [5, 7], [7, 10]]),
    definition(['7'], 'major', [...major, [7, 10]]),
    definition(['maj7', 'M7', 'Δ7', '7M'], 'major', [...major, [7, 11]]),
    definition(['m7', 'min7'], 'minor', [...minor, [7, 10]]),
    definition(['m7b5', 'm7♭5', 'ø7', 'ø'], 'diminished', [...diminished, [7, 10]]),
    definition(['dim7', '°7'], 'diminished', [...diminished, [7, 9]]),
    definition(['6'], 'major', [...major, [6, 9]]),
    definition(['m6'], 'minor', [...minor, [6, 9]]),
    definition(['add9'], 'major', [...major, [9, 14]]),
    definition(['madd9'], 'minor', [...minor, [9, 14]]),
    definition(['9'], 'major', [...major, [7, 10], [9, 14]]),
    definition(['maj9', 'M9'], 'major', [...major, [7, 11], [9, 14]]),
    definition(['m9'], 'minor', [...minor, [7, 10], [9, 14]]),
];
const byAlias = new Map(chordVocabulary.flatMap((entry) => entry.aliases.map((alias) => [alias, entry])));
const rootPattern = '[A-G](?:#{1,2}|b{1,2}|♯{1,2}|♭{1,2}|𝄪|𝄫)?';
function symbolPattern(root) {
    return new RegExp(`^(${root})([^/]*)(?:/(${root}))?$`, 'u');
}
const writtenSymbolPattern = symbolPattern(rootPattern);
// Derived sounding roots and basses can require more than two repeated ASCII accidentals.
const interpretationPattern = symbolPattern('[A-G](?:#+|b+|♯+|♭+|𝄪|𝄫)?');
// These established chart spellings have no complete formula in the current vocabulary.
const notationOnly = new Set(['mMaj7', 'aug7', '+7', '7#5', '7b5', '7b9', '7#9', '11', 'm11', '13', 'm13']);
export function classifyChordNotation(symbol, frame = 'written') {
    const pattern = frame === 'written' ? writtenSymbolPattern : interpretationPattern;
    const match = pattern.exec(symbol);
    if (!match || match[0] !== symbol || /\s/u.test(symbol))
        return { kind: 'invalid' };
    const suffix = match[2];
    const written = { root: match[1], suffix, ...(match[3] ? { bass: match[3] } : {}) };
    const definition = byAlias.get(suffix);
    if (definition)
        return { kind: 'supported', written, canonicalSuffix: definition.aliases[0] };
    return notationOnly.has(suffix) ? { kind: 'notation-only', written } : { kind: 'unclassified', written };
}
export function musicalNote(name) {
    return parseNote(name.replaceAll('♯', '#').replaceAll('♭', 'b').replaceAll('𝄪', '##').replaceAll('𝄫', 'bb'));
}
function buildChord(original, symbol, root, modifier, bass) {
    const entry = byAlias.get(modifier);
    const tones = entry.formula.map(([degree, semitones]) => {
        const letterSteps = degree - 1;
        const note = spellAbove(root, letterSteps % 7, semitones - 12 * Math.floor(letterSteps / 7));
        const interval = chordInterval(root, note).label.replace(/\d+$/u, String(degree));
        return { degree, semitones, note, interval };
    });
    return {
        status: 'supported', original, symbol, root, modifier, suffix: entry.aliases[0], quality: entry.quality, tones,
        ...(bass ? { bass, bassRole: bass.pitchClass === root.pitchClass ? 'root' :
                tones.some(({ note }) => note.pitchClass === bass.pitchClass) ? 'inversion' : 'additional' } : {}),
    };
}
export function interpretChord(symbol) {
    const notation = classifyChordNotation(symbol, 'derived');
    if (notation.kind === 'invalid')
        return { status: 'unsupported', original: symbol };
    const { root: rootName, suffix: modifier, bass: bassName } = notation.written;
    const root = musicalNote(rootName);
    const bass = bassName ? musicalNote(bassName) : undefined;
    return notation.kind === 'supported' ? buildChord(symbol, symbol, root, modifier, bass)
        : { status: 'unsupported', original: symbol, root, modifier, ...(bass ? { bass } : {}) };
}
// One fixed upward spelled interval for each capo offset; use the same interval for root and bass.
const capoLetterSteps = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
export function capoNote(note, capo) {
    if (!Number.isInteger(capo) || capo < 0 || capo > 12)
        throw new RangeError('Capo must be an integer from 0 through 12');
    // Symbols describe pitch classes, so a full octave preserves spelling.
    return capo === 0 || capo === 12 ? note : spellAbove(note, capoLetterSteps[capo], capo);
}
export function capoChord(written, capo) {
    const root = capoNote(written.root, capo);
    if (root === written.root)
        return written;
    const bass = written.bass ? capoNote(written.bass, capo) : undefined;
    const symbol = formatNote(root) + written.modifier + (bass ? '/' + formatNote(bass) : '');
    return buildChord(written.original, symbol, root, written.modifier, bass);
}
export function soundingChordMidi(chord) {
    const root = writtenPitch(chord.root, 3).midi;
    const tones = chord.tones.map(({ semitones }) => root + semitones);
    if (chord.bass)
        tones.unshift(root - (toPitchClass(chord.root.pitchClass - chord.bass.pitchClass) || 12));
    return tones;
}
