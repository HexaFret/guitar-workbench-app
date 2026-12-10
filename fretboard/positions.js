import { midiPitch } from '../theory/pitch.js';
export const STANDARD_TUNING = Object.freeze([40, 45, 50, 55, 59, 64]);
function checkFret(fret) {
    if (!Number.isSafeInteger(fret) || fret < 0) {
        throw new RangeError('Fret and capo positions must be nonnegative integers');
    }
}
export function fretPosition(string, relativeFret, capo = 0) {
    const openMidi = STANDARD_TUNING[6 - string];
    if (openMidi === undefined) {
        throw new RangeError('Guitar string must be numbered 1 through 6');
    }
    checkFret(relativeFret);
    checkFret(capo);
    const physicalFret = capo + relativeFret;
    return { string, capo, relativeFret, physicalFret, ...midiPitch(openMidi + physicalFret) };
}
