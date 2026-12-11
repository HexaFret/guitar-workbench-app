import { chordInterval, diatonicHarmony, scaleDegree } from '../theory/harmony.js';
import { formatNote, parseNote, writtenPitch } from '../theory/pitch.js';
import { musicalNote } from '../theory/chords.js';
import { fretPosition } from '../fretboard/positions.js';
export const tonicSpellings = [
    ['C', 'B#'], ['C#', 'Db'], ['D'], ['Eb', 'D#'], ['E', 'Fb'], ['F', 'E#'],
    ['F#', 'Gb'], ['G'], ['Ab', 'G#'], ['A'], ['Bb', 'A#'], ['B', 'Cb'],
];
export const guitarStrings = [
    { number: 1, name: 'E4' }, { number: 2, name: 'B3' }, { number: 3, name: 'G3' },
    { number: 4, name: 'D3' }, { number: 5, name: 'A2' }, { number: 6, name: 'E2' },
];
export function keyHarmony(spelling, mode) {
    const tonic = parseNote(spelling);
    const chords = diatonicHarmony(tonic, mode);
    const notes = chords.map((chord) => chord.notes[0]);
    return { tonic, mode, chords, notes };
}
export function chordName(chord) {
    const suffix = { major: '', minor: 'm', diminished: 'dim', augmented: 'aug' };
    return formatNote(chord.notes[0]) + suffix[chord.quality];
}
export function romanNumeral(chord) {
    const numeral = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][chord.degree - 1];
    const lower = chord.quality === 'minor' || chord.quality === 'diminished';
    const suffix = { major: '', minor: '', diminished: '°', augmented: '+' };
    return (lower ? numeral.toLowerCase() : numeral) + suffix[chord.quality];
}
export function boardNotes(key, chord, lastFret, capo, showScale, labels) {
    const root = chord.notes[0];
    return guitarStrings.flatMap(({ number }) => {
        const notes = [];
        for (let physical = capo; physical <= lastFret; physical += 1) {
            const position = fretPosition(number, physical - capo, capo);
            const note = key.notes.find(({ pitchClass }) => pitchClass === position.pitchClass);
            if (!note)
                continue;
            const kind = note.pitchClass === root.pitchClass ? 'root'
                : chord.notes.some(({ pitchClass }) => pitchClass === note.pitchClass) ? 'chord' : 'scale';
            if (kind === 'scale' && !showScale)
                continue;
            const name = formatNote(note);
            const label = labels === 'name' ? name
                : labels === 'degree' ? String(scaleDegree(key.tonic, key.mode, note.pitchClass))
                    : chordInterval(root, note).label;
            notes.push({ ...position, kind, label, name });
        }
        return notes;
    });
}
export function chordMidi(chord) {
    const root = chord.notes[0];
    const rootMidi = writtenPitch(root, 3).midi;
    return chord.notes.map((note) => rootMidi + chordInterval(root, note).semitones);
}
export function explorationNotes(chord, key, lastFret, capo, showScale, labels) {
    const context = key ? keyHarmony(key.tonic, key.mode) : undefined;
    const tones = new Map(chord.tones.map((tone) => [tone.note.pitchClass, tone]));
    return guitarStrings.flatMap(({ number }) => {
        const notes = [];
        for (let physical = capo; physical <= lastFret; physical += 1) {
            const position = fretPosition(number, physical - capo, capo);
            const pitch = position.pitchClass;
            const tone = tones.get(pitch);
            const explicitBass = chord.bass?.pitchClass === pitch;
            const scaleNote = showScale ? context?.notes.find(({ pitchClass }) => pitchClass === pitch) : undefined;
            const note = tone?.note ?? (explicitBass ? chord.bass : scaleNote);
            if (!note)
                continue;
            const kind = pitch === chord.root.pitchClass ? 'root' : tone || explicitBass ? 'chord' : 'scale';
            const name = formatNote(note);
            const degree = key ? scaleDegree(musicalNote(key.tonic), key.mode, pitch) : null;
            const label = labels === 'name' ? name : labels === 'degree' ? String(degree ?? '—')
                : tone?.interval ?? chordInterval(chord.root, note).label;
            notes.push({ ...position, name, kind, label, explicitBass });
        }
        return notes;
    });
}
