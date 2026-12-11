import { interpretChord } from '../theory/chords.js';
import { toPitchClass } from '../theory/pitch.js';
export const SIGNATURE_VERSION = 2;
function resolvedChord(event, frame) {
    if (event.interpretation.status !== 'recognized')
        return undefined;
    const chord = frame === 'sounding' ? event.sounding?.chord : event.interpretation.written;
    if (!chord)
        return undefined;
    const result = interpretChord(chord.root + chord.suffix + (chord.bass ? '/' + chord.bass : ''));
    return result.status === 'supported' ? result : undefined;
}
function components(chord) {
    const root = chord.root.pitchClass;
    return [root, chord.suffix,
        chord.bass === undefined ? null : toPitchClass(chord.bass.pitchClass - root)];
}
export function exactToken(event, frame) {
    if (event.interpretation.status !== 'recognized')
        return undefined;
    if (frame === 'unresolved')
        return event.symbol;
    const chord = resolvedChord(event, frame);
    return chord ? JSON.stringify(components(chord)) : undefined;
}
export function canonicalSignature(tokens, frame) {
    return JSON.stringify([SIGNATURE_VERSION, 'exact', frame, tokens.length, tokens]);
}
/** The caller must supply the pitch frame applicable to the events. The frame is part of the signature. */
export function transpositionSignature(events, frame) {
    if (frame === 'unresolved' || events.length === 0)
        return null;
    const chords = events.map((event) => resolvedChord(event, frame));
    const first = chords[0];
    if (!first || chords.some((chord) => chord === undefined))
        return null;
    const origin = first.root.pitchClass;
    return JSON.stringify([SIGNATURE_VERSION, 'transposition', frame, chords.map((chord) => {
            const [root, quality, bass] = components(chord);
            return [toPitchClass(root - origin), quality, bass];
        })]);
}
