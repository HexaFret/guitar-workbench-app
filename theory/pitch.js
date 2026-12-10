const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const naturalPitchClasses = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export class SpelledNote {
    letter;
    accidental;
    #pitchClass;
    constructor(letter, accidental) {
        if (!letters.includes(letter) || !Number.isSafeInteger(accidental)) {
            throw new RangeError('Expected a note letter and an integer accidental');
        }
        this.letter = letter;
        this.accidental = accidental;
        this.#pitchClass = toPitchClass(naturalPitchClasses[letter] + accidental);
        Object.freeze(this);
    }
    get pitchClass() {
        return this.#pitchClass;
    }
}
export function toPitchClass(semitones) {
    if (!Number.isSafeInteger(semitones)) {
        throw new RangeError('Semitones must be a safe integer');
    }
    return ((semitones % 12 + 12) % 12);
}
export function midiPitch(midi) {
    if (midi < 0 || midi > 127) {
        throw new RangeError('MIDI pitch must be between 0 and 127');
    }
    return { midi, pitchClass: toPitchClass(midi) };
}
export function parseNote(name) {
    const match = /^([A-G])(#+|b+)?$/.exec(name);
    if (!match || match[0] !== name) {
        throw new RangeError('Expected an uppercase note letter with optional sharps or flats');
    }
    const letter = match[1];
    const signs = match[2] ?? '';
    const accidental = signs.startsWith('b') ? -signs.length : signs.length;
    return new SpelledNote(letter, accidental);
}
export function formatNote(note) {
    const sign = note.accidental < 0 ? 'b' : '#';
    return note.letter + sign.repeat(Math.abs(note.accidental));
}
// Use the intended letter and its octave crossing to retain the exact spelling.
export function spellAbove(root, letterSteps, semitones) {
    if (!Number.isInteger(letterSteps) || letterSteps < 0 || letterSteps >= letters.length) {
        throw new RangeError('Letter steps must be between 0 and 6');
    }
    const index = letters.indexOf(root.letter) + letterSteps;
    const letter = letters[index % letters.length];
    const natural = naturalPitchClasses[letter] + 12 * Math.floor(index / letters.length);
    const target = naturalPitchClasses[root.letter] + root.accidental + semitones;
    return new SpelledNote(letter, target - natural);
}
export function ascendingLetterSteps(root, note) {
    return (letters.indexOf(note.letter) - letters.indexOf(root.letter) + letters.length) % letters.length;
}
// The octave belongs to the written letter, so B#3 and C4 both sound at MIDI 60.
export function writtenPitch(note, octave) {
    if (!Number.isSafeInteger(octave)) {
        throw new RangeError('Octave must be a safe integer');
    }
    return midiPitch(12 * (octave + 1) + naturalPitchClasses[note.letter] + note.accidental);
}
