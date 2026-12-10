import { ascendingLetterSteps, spellAbove, toPitchClass } from './pitch.js';
const scaleOffsets = {
    major: [0, 2, 4, 5, 7, 9, 11],
    naturalMinor: [0, 2, 3, 5, 7, 8, 10],
};
const triadOffsets = {
    major: [0, 4, 7],
    minor: [0, 3, 7],
    diminished: [0, 3, 6],
    augmented: [0, 4, 8],
};
export function scale(tonic, mode) {
    return scaleOffsets[mode].map((offset, index) => spellAbove(tonic, index, offset));
}
export function triad(root, quality) {
    const [, third, fifth] = triadOffsets[quality];
    return [spellAbove(root, 0, 0), spellAbove(root, 2, third), spellAbove(root, 4, fifth)];
}
export function diatonicHarmony(tonic, mode) {
    const notes = scale(tonic, mode);
    return notes.map((root, index) => {
        const third = notes[(index + 2) % 7];
        const fifth = notes[(index + 4) % 7];
        const thirdOffset = toPitchClass(third.pitchClass - root.pitchClass);
        const fifthOffset = toPitchClass(fifth.pitchClass - root.pitchClass);
        const quality = Object.keys(triadOffsets).find((candidate) => {
            const [, candidateThird, candidateFifth] = triadOffsets[candidate];
            return candidateThird === thirdOffset && candidateFifth === fifthOffset;
        });
        if (!quality) {
            throw new Error('Unsupported diatonic triad');
        }
        return { degree: (index + 1), quality, notes: [root, third, fifth] };
    });
}
export function scaleDegree(tonic, mode, pitchClass) {
    const index = scale(tonic, mode).findIndex((note) => note.pitchClass === pitchClass);
    return index === -1 ? null : (index + 1);
}
export function chordInterval(root, note) {
    const steps = ascendingLetterSteps(root, note);
    const number = (steps + 1);
    const expected = spellAbove(root, steps, scaleOffsets.major[steps]);
    const difference = note.accidental - expected.accidental;
    const perfectFamily = number === 1 || number === 4 || number === 5;
    let quality;
    if (difference > 0) {
        quality = 'A'.repeat(difference);
    }
    else if (difference === 0) {
        quality = perfectFamily ? 'P' : 'M';
    }
    else if (difference === -1 && !perfectFamily) {
        quality = 'm';
    }
    else {
        quality = 'd'.repeat(-difference - (perfectFamily ? 0 : 1));
    }
    return { number, semitones: toPitchClass(note.pitchClass - root.pitchClass), label: quality + number };
}
