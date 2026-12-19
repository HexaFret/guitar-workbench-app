import { classifyChordNotation, interpretChord } from '../theory/chords.js';
import { toPitchClass } from '../theory/pitch.js';
const RESOLVED_SIGNATURE_VERSION = 2;
const WRITTEN_SIGNATURE_VERSION = 3;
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
export function writtenAliasToken(symbol) {
    const notation = classifyChordNotation(symbol);
    if (notation.kind === 'notation-only')
        return symbol;
    if (notation.kind !== 'supported')
        return undefined;
    const { root, bass } = notation.written;
    return root + notation.canonicalSuffix + (bass ? '/' + bass : '');
}
export function exactToken(event, frame) {
    if (frame === 'unresolved') {
        return 'written' in event.interpretation ? writtenAliasToken(event.symbol) : undefined;
    }
    const chord = resolvedChord(event, frame);
    return chord ? JSON.stringify(components(chord)) : undefined;
}
export function canonicalSignature(tokens, chart) {
    return chart.pitchFrame === 'unresolved'
        ? JSON.stringify([WRITTEN_SIGNATURE_VERSION, 'written-alias', chart.id, tokens.length, tokens])
        : JSON.stringify([RESOLVED_SIGNATURE_VERSION, 'exact', chart.pitchFrame, tokens.length, tokens]);
}
export function literalSignature(symbols, documentId) {
    return JSON.stringify([WRITTEN_SIGNATURE_VERSION, 'written-literal', documentId, symbols.length, symbols]);
}
export function legacyWrittenSignature(symbols) {
    return JSON.stringify([RESOLVED_SIGNATURE_VERSION, 'exact', 'unresolved', symbols.length, symbols]);
}
export function legacyWrittenTokens(signature) {
    if (!signature.startsWith('[2,"exact","unresolved",'))
        return undefined;
    const data = JSON.parse(signature);
    if (!Array.isArray(data) || !Array.isArray(data[4]) ||
        !data[4].every((token) => typeof token === 'string'))
        return undefined;
    return data[4];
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
    return JSON.stringify([RESOLVED_SIGNATURE_VERSION, 'transposition', frame, chords.map((chord) => {
            const [root, quality, bass] = components(chord);
            return [toPitchClass(root - origin), quality, bass];
        })]);
}
