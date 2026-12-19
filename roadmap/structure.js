import { chordGapOffsets } from '../chart/model.js';
import { canonicalSignature, transpositionSignature } from './signatures.js';
export const STRUCTURE_LIMITS = { span: 256, comparisons: 512, edits: 2 };
const endOf = (range) => range.start + range.length;
export function indexedRanges(chart) {
    const sections = new Map();
    const rows = [];
    for (const event of chart.chords) {
        const previous = chart.chords[event.order - 1];
        if (!previous || previous.sectionId !== event.sectionId || previous.lineId !== event.lineId) {
            rows.push({ start: event.order, length: 1 });
        }
        else {
            const last = rows.at(-1);
            rows[rows.length - 1] = { ...last, length: last.length + 1 };
        }
        const section = sections.get(event.sectionId);
        sections.set(event.sectionId, section ? { ...section, length: section.length + 1 } : { start: event.order, length: 1 });
    }
    return { sections, rows };
}
export function completeTokens(range, tokens, breaks) {
    if (endOf(range) > tokens.length)
        return undefined;
    const result = [];
    for (let i = range.start; i < endOf(range); i++) {
        if (tokens[i] === undefined || (i > range.start && breaks[i]))
            return undefined;
        result.push(tokens[i]);
    }
    return result;
}
// Banded Levenshtein alignment. Keep only paths within the supported edit budget.
// Multiple optimal paths are evidence of ambiguity, so no edit script is asserted.
function align(reference, actual, events) {
    const limit = STRUCTURE_LIMITS.edits;
    const rows = Array.from({ length: reference.length + 1 }, () => new Map());
    rows[0].set(0, { cost: 0, tied: false });
    for (let i = 0; i <= reference.length; i++) {
        for (let j = Math.max(0, i - limit); j <= Math.min(actual.length, i + limit); j++) {
            if (i === 0 && j === 0)
                continue;
            const steps = [];
            if (i && j)
                steps.push({ i: i - 1, j: j - 1,
                    kind: reference.tokens[i - 1] === actual.tokens[j - 1] ? 'match' : 'substitute' });
            if (i)
                steps.push({ i: i - 1, j, kind: 'omit' });
            if (j)
                steps.push({ i, j: j - 1, kind: 'insert' });
            let best;
            for (const step of steps) {
                const prior = rows[step.i].get(step.j);
                if (!prior)
                    continue;
                const cost = prior.cost + Number(step.kind !== 'match');
                if (cost > limit)
                    continue;
                if (!best || cost < best.cost)
                    best = { cost, tied: prior.tied, previous: step };
                else if (cost === best.cost)
                    best = { ...best, tied: true };
            }
            if (best)
                rows[i].set(j, best);
        }
    }
    let i = reference.length;
    let j = actual.length;
    const last = rows[i].get(j);
    if (!last || Math.max(i, j) - last.cost < Math.ceil(Math.max(i, j) * 0.75))
        return undefined;
    if (last.tied)
        return { distance: last.cost, tied: true, edits: [] };
    const edits = [];
    while (i || j) {
        const step = rows[i].get(j).previous;
        if (step.kind !== 'match')
            edits.push({
                kind: step.kind,
                reference: step.kind === 'insert' ? undefined : events[reference.start + step.i],
                actual: step.kind === 'omit' ? undefined : events[actual.start + step.j],
                referenceOffset: step.i,
                actualOffset: step.j,
            });
        i = step.i;
        j = step.j;
    }
    return { distance: last.cost, tied: false, edits: edits.reverse() };
}
/** Layout is evidence only. Every range remains an index into the original ordered events. */
export function sectionStructure(chart, tokens, breaks, available) {
    const { sections, rows } = indexedRanges(chart);
    const transposed = new Map();
    const candidates = [];
    let skipped = 0;
    const lineById = new Map(chart.revision.lines.map((line) => [line.id, line.content]));
    const gaps = chordGapOffsets(chart);
    let nextGap = 0;
    for (const { id, body } of chart.sections) {
        const range = sections.get(id);
        const firstLine = lineById.get(body[0]);
        const lastLine = lineById.get(body.at(-1));
        if (!range || !firstLine || !lastLine)
            continue;
        while (nextGap < gaps.length && gaps[nextGap] < firstLine.start)
            nextGap++;
        // A leading or trailing unexpanded repeat can make the whole section uncertain
        // even if all of its observed chord events form a contiguous run.
        if (nextGap < gaps.length && gaps[nextGap] < lastLine.end)
            continue;
        if (range.length < 2 || !available(range))
            continue;
        if (range.length > STRUCTURE_LIMITS.span || endOf(range) > tokens.length) {
            skipped++;
            continue;
        }
        const sequence = completeTokens(range, tokens, breaks);
        if (!sequence)
            continue;
        candidates.push({ ...range, id, tokens: sequence, exact: canonicalSignature(sequence, chart),
            anchors: new Set(sequence.slice(1).map((token, i) => JSON.stringify([sequence[i], token]))) });
    }
    const exactGroups = new Map();
    const transpositions = new Map();
    for (const candidate of candidates) {
        const group = exactGroups.get(candidate.exact);
        if (group)
            group.push(candidate);
        else
            exactGroups.set(candidate.exact, [candidate]);
        if (chart.pitchFrame === 'unresolved')
            continue;
        const signature = transpositionSignature(chart.chords.slice(candidate.start, endOf(candidate)), chart.pitchFrame);
        if (!signature)
            continue;
        const reference = transpositions.get(signature);
        if (!reference)
            transpositions.set(signature, candidate);
        else if (reference.exact !== candidate.exact)
            transposed.set(candidate.id, reference.id);
    }
    const rowByStart = new Map(rows.map((row) => [row.start, row.length]));
    const references = [];
    const referenceKeys = new Map();
    const pending = new Map();
    let comparisons = 0;
    let limited = false;
    for (const actual of candidates) {
        const exact = exactGroups.get(actual.exact);
        const reference = exact[0];
        if (exact.length > 1 && reference !== actual) {
            pending.set(actual.id, { kind: 'exact', reference: reference.id });
            referenceKeys.set(reference.id, reference.exact);
            continue;
        }
        const plausible = [];
        // Exact recurring sections keep their own identity. A one-off may join a prior reference, never a variant.
        if (exact.length === 1) {
            for (const candidate of references) {
                if (comparisons >= STRUCTURE_LIMITS.comparisons) {
                    limited = true;
                    break;
                }
                comparisons++;
                if (Math.abs(candidate.length - actual.length) > STRUCTURE_LIMITS.edits ||
                    ![...candidate.anchors].some((anchor) => actual.anchors.has(anchor)))
                    continue;
                const result = align(candidate, actual, chart.chords);
                if (result)
                    plausible.push({ reference: candidate, result });
            }
        }
        if (limited)
            continue;
        plausible.sort((a, b) => a.result.distance - b.result.distance || a.reference.start - b.reference.start);
        const best = plausible[0];
        if (!best) {
            references.push(actual);
            continue;
        }
        const tied = plausible.filter(({ result }) => result.distance === best.result.distance);
        if (tied.length > 1 || best.result.tied) {
            pending.set(actual.id, { kind: 'ambiguous', alternatives: tied.map(({ reference }) => reference.id),
                distance: best.result.distance });
            continue;
        }
        referenceKeys.set(best.reference.id, best.reference.exact);
        const edits = best.result.edits;
        const tail = actual.start + actual.length - edits.length;
        const possibleTurnaround = edits.length > 0 && tail > actual.start && endOf(actual) < chart.chords.length &&
            rowByStart.get(tail) === edits.length &&
            edits.every(({ kind, referenceOffset, actual: event }, index) => kind === 'insert' && referenceOffset === best.reference.length && event?.order === tail + index);
        pending.set(actual.id, { kind: 'variant', reference: best.reference.id, distance: best.result.distance,
            edits, possibleTurnaround });
    }
    return { sections, referenceKeys, pending, transposed, skipped, limited, comparisons, candidateCount: candidates.length };
}
export function materializeSectionEvidence(structure, identify) {
    const evidence = new Map();
    for (const [id, signature] of structure.referenceKeys) {
        evidence.set(id, { kind: 'reference', familyId: identify(JSON.stringify(['section', 1, signature])) });
    }
    for (const [id, item] of structure.pending) {
        evidence.set(id, { ...item, familyId: item.reference ? evidence.get(item.reference)?.familyId : undefined });
    }
    return evidence;
}
