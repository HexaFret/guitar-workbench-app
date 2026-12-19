import { chordGapOffsets } from '../chart/model.js';
import { capoChord, capoNote, interpretChord, musicalNote } from '../theory/chords.js';
import { diatonicHarmony, scale } from '../theory/harmony.js';
import { ascendingLetterSteps, formatNote, toPitchClass } from '../theory/pitch.js';
const preferred = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const minorPreferred = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
export function keyLabel(key) {
    return `${key.tonic} ${key.mode === 'major' ? 'major' : 'natural minor'}`;
}
export function interpretChart(chart, settings) {
    const capoClaims = chart.directives.filter(({ name }) => name === 'capo');
    const capoValues = [...new Set(capoClaims.flatMap(({ claim }) => claim?.kind === 'capo' ? [claim.value] : []))];
    const importedCapo = capoClaims.length > 0 && capoClaims.every(({ claim }) => claim?.kind === 'capo') &&
        capoValues.length === 1 && capoValues[0] <= 12 ? capoValues[0] : undefined;
    const capo = settings.capo ?? importedCapo;
    const capoEvidence = settings.capo === undefined && importedCapo !== undefined ? capoClaims[0]?.source : undefined;
    const capoStatus = settings.capo !== undefined ? 'Owner-selected capo' : importedCapo !== undefined ? 'Imported capo'
        : capoClaims.length ? 'Imported capo is conflicting or invalid' : 'No imported capo';
    const keyClaims = chart.directives.filter(({ name }) => name === 'key');
    const resolvedFrame = settings.notation === 'sounding' || (settings.notation === 'shape' && capo !== undefined);
    const events = chart.chords.map((event) => {
        const { status } = event.interpretation;
        if (status === 'ambiguous')
            return { event, reason: 'Ambiguous chart token' };
        const written = interpretChord(event.symbol);
        if (written.status === 'unsupported' || status !== 'recognized') {
            // For parser-unsupported tokens, require a musical modifier cue in addition to a valid note.
            const musicalModifier = /^(?:[0-9(+°øΔ-]|maj|min|dim|aug|sus|add|m[0-9(])/u;
            if (!resolvedFrame || !written.root || (status !== 'notation-only' && status !== 'recognized' && !musicalModifier.test(written.modifier ?? ''))) {
                return { event, reason: 'Unsupported chord symbol' };
            }
            const root = settings.notation === 'shape' ? capoNote(written.root, capo) : written.root;
            const bass = settings.notation === 'shape' && written.bass ? capoNote(written.bass, capo) : written.bass;
            return { event, reason: 'Unsupported chord symbol', verifiedNotes: { root, bass } };
        }
        if (settings.notation === 'unresolved')
            return { event, reason: 'Written pitch frame unresolved' };
        if (settings.notation === 'shape' && capo === undefined)
            return { event, reason: 'Choose a capo for written shapes' };
        return settings.notation === 'shape'
            ? { event, chord: capoChord(written, capo), provenance: 'shape transposed by capo' }
            : { event, chord: written, provenance: 'written sounding notation' };
    });
    const byId = new Map(events.map((entry) => [entry.event.id, entry]));
    const projection = {
        ...chart,
        pitchFrame: resolvedFrame ? 'sounding' : 'unresolved',
        chords: events.map(({ event, chord }) => chord ? {
            ...event,
            sounding: {
                chord: { root: formatNote(chord.root), suffix: chord.modifier, ...(chord.bass ? { bass: formatNote(chord.bass) } : {}) },
                evidence: capoEvidence ?? event.source,
            },
        } : { ...event, sounding: undefined }),
    };
    return { projection, events, byId, capo, capoStatus, capoClaims, keyClaims };
}
export function interpretKeyMetadata(claims, frame, capo) {
    if (!claims.length)
        return { status: 'absent' };
    const parsed = claims.map(({ value }) => parseKeyClaim(value ?? ''));
    const unique = new Set(parsed.flatMap((key) => key ? [keyLabel(key)] : []));
    if (unique.size > 1)
        return { status: 'conflicting' };
    const key = parsed[0];
    if (!key || parsed.some((claim) => !claim))
        return { status: 'unsupported' };
    if (frame === 'unresolved')
        return { status: 'unresolved-frame' };
    if (frame === 'sounding')
        return { status: 'sounding', soundingKey: key };
    if (capo === undefined)
        return { status: 'unresolved-capo', shapeKey: key };
    return {
        status: 'transposed', shapeKey: key,
        soundingKey: { ...key, tonic: formatNote(capoNote(musicalNote(key.tonic), capo)) },
    };
}
function parseKeyClaim(text) {
    const match = /^([A-G](?:[#b♯♭]{1,2})?)\s*(major|maj|minor|min|m)?$/u.exec(text.trim());
    if (!match)
        return undefined;
    return {
        tonic: formatNote(musicalNote(match[1])),
        mode: ['minor', 'min', 'm'].includes(match[2] ?? '') ? 'naturalMinor' : 'major',
    };
}
export function scaleFit(chord, key, verifiedNotes) {
    if ((!chord && !verifiedNotes) || !key)
        return { status: 'undetermined', outside: [] };
    const classes = new Set(scale(musicalNote(key.tonic), key.mode).map(({ pitchClass }) => pitchClass));
    const notes = chord ? chord.tones.map(({ note }) => note) : [verifiedNotes.root];
    const bass = chord?.bass ?? verifiedNotes?.bass;
    if (bass)
        notes.push(bass);
    const outside = [...new Map(notes.filter(({ pitchClass }) => !classes.has(pitchClass))
            .map((note) => [formatNote(note), note])).values()];
    return { status: outside.length ? 'non-diatonic' : chord ? 'diatonic' : 'undetermined', outside };
}
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
function degreeFor(note, key) {
    const tonic = musicalNote(key.tonic);
    const degree = ascendingLetterSteps(tonic, note);
    const expected = scale(tonic, key.mode)[degree];
    const delta = note.accidental - expected.accidental;
    return { degree, accidental: delta < 0 ? 'b'.repeat(-delta) : '#'.repeat(delta) };
}
export function relationship(chord, key, style) {
    if (!chord || !key)
        return 'Unresolved relationship';
    const { degree, accidental } = degreeFor(chord.root, key);
    const lower = chord.quality === 'minor' || chord.quality === 'diminished';
    const root = style === 'nashville' ? String(degree + 1) : lower ? roman[degree].toLowerCase() : roman[degree];
    let suffix = chord.suffix;
    if (style === 'roman') {
        if (chord.quality === 'minor')
            suffix = suffix.slice(1);
        if (chord.quality === 'diminished') {
            suffix = suffix === 'dim' ? '°' : suffix === 'dim7' ? '°7' : 'ø7';
        }
        if (chord.quality === 'augmented')
            suffix = '+';
    }
    const bass = chord.bass ? degreeFor(chord.bass, key) : undefined;
    const bassLabel = bass ? ` (bass: ${bass.accidental}${style === 'roman' ? roman[bass.degree] : bass.degree + 1})` : '';
    return accidental + root + suffix + bassLabel;
}
function dominantTo(chord, target) {
    return chord.quality === 'major' && ['', '7', '9'].includes(chord.suffix) &&
        toPitchClass(chord.root.pitchClass - target.root.pitchClass) === 7;
}
export function rankKeys(interpretation) {
    const { projection: chart, events } = interpretation;
    const gaps = chordGapOffsets(chart);
    let g = 0;
    const supported = events.filter((entry) => entry.chord !== undefined);
    const distinct = new Map();
    for (const entry of supported) {
        const { chord } = entry;
        const identity = JSON.stringify([chord.root.pitchClass, chord.suffix, chord.bass?.pitchClass]);
        if (!distinct.has(identity))
            distinct.set(identity, entry);
    }
    const pairs = [];
    for (const [index, after] of events.entries()) {
        const before = events[index - 1];
        let gap = false;
        while (g < gaps.length && gaps[g] < after.event.source.start) {
            if (before && gaps[g] >= before.event.source.end)
                gap = true;
            g++;
        }
        if (before?.chord && after.chord && !gap && before.event.sectionId === after.event.sectionId) {
            pairs.push({ before: { ...before, chord: before.chord }, after: { ...after, chord: after.chord } });
        }
    }
    const endings = new Set();
    const lineEnds = new Map(chart.revision.lines.map((line) => [line.id, line.content.end]));
    for (const section of chart.sections) {
        const last = section.chords.at(-1);
        const entry = last ? interpretation.byId.get(last) : undefined;
        const end = lineEnds.get(section.body.at(-1));
        if (section.heading && entry?.chord && end !== undefined &&
            !gaps.some((gap) => gap >= entry.event.source.end && gap <= end))
            endings.add(entry.event.id);
    }
    const candidates = [];
    for (const [mode, tonics] of [['major', preferred], ['naturalMinor', minorPreferred]]) {
        for (const tonic of tonics) {
            const key = { tonic, mode };
            const root = musicalNote(tonic);
            const scaleChords = diatonicHarmony(root, mode);
            const classes = new Set(scaleChords.map(({ notes }) => notes[0].pitchClass));
            const evidence = [];
            const counterevidence = [];
            for (const { event, chord } of distinct.values()) {
                const events = [event.id];
                const triad = scaleChords.find(({ notes }) => notes[0].pitchClass === chord.root.pitchClass);
                if (triad) {
                    evidence.push({ kind: 'root', points: 1, events });
                    if (triad.quality === chord.quality)
                        evidence.push({ kind: 'triad', points: 2, events });
                }
                const seventh = chord.tones.find(({ degree }) => degree === 7);
                if (seventh && classes.has(seventh.note.pitchClass))
                    evidence.push({ kind: 'seventh', points: 1, events });
                const { outside } = scaleFit(chord, key);
                if (outside.length)
                    counterevidence.push({ id: event.id, notes: outside.map(formatNote) });
            }
            const cadence = pairs.find(({ before, after }) => after.chord.root.pitchClass === root.pitchClass &&
                after.chord.quality === (mode === 'major' ? 'major' : 'minor') && dominantTo(before.chord, after.chord));
            if (cadence)
                evidence.push({ kind: 'dominant', points: 2, events: [cadence.before.event.id, cadence.after.event.id] });
            const ending = supported.find(({ event, chord }) => endings.has(event.id) && chord.root.pitchClass === root.pitchClass);
            if (ending)
                evidence.push({ kind: 'ending', points: 1, events: [ending.event.id] });
            candidates.push({ key, evidence, counterevidence, score: evidence.reduce((sum, item) => sum + item.points, 0) });
        }
    }
    candidates.sort((a, b) => b.score - a.score);
    const first = candidates[0];
    const inferred = distinct.size >= 2 && first.score > 0 && first.score > candidates[1].score ? first.key : undefined;
    return {
        candidates, inferred, supportedCount: supported.length, distinctCount: distinct.size,
        excluded: events.filter(({ chord }) => chord === undefined),
        possibleSecondaryDominant(id, key) {
            const pair = pairs.find(({ before }) => before.event.id === id);
            if (!pair || !dominantTo(pair.before.chord, pair.after.chord))
                return undefined;
            const { tonic, mode } = key;
            const root = musicalNote(tonic);
            if (pair.after.chord.root.pitchClass === root.pitchClass)
                return undefined;
            const target = diatonicHarmony(root, mode).find(({ notes, quality }) => notes[0].pitchClass === pair.after.chord.root.pitchClass && quality === pair.after.chord.quality);
            if (!target)
                return undefined;
            const numeral = roman[target.degree - 1];
            return 'V/' + (target.quality === 'minor' ? numeral.toLowerCase() : numeral);
        },
    };
}
