import { chordGapOffsets } from '../chart/model.js';
import { applyCorrection, expandGroup } from './groups.js';
import { canonicalSignature, exactToken } from './signatures.js';
export const DETECTOR_VERSION = 1;
export const ANALYSIS_EVENT_LIMIT = 4000;
const VARIATION_CHECK_LIMIT = 120_000;
const MAX_WINDOW = 16;
export const INITIAL_WINDOW = { min: 2, max: 8 };
const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function nonoverlapping(matches, available = (_match) => true) {
    let end = 0;
    return matches.filter((match) => {
        if (match.start < end || !available(match))
            return false;
        end = match.start + match.length;
        return true;
    });
}
function validateBounds(bounds) {
    if (!Number.isInteger(bounds.min) || !Number.isInteger(bounds.max) ||
        bounds.min < 2 || bounds.max < bounds.min || bounds.max > MAX_WINDOW) {
        throw new Error(`Progression search bounds must be between two and ${MAX_WINDOW} events.`);
    }
}
function buildWindows(chart, tokens, bounds) {
    const barriers = chordGapOffsets(chart);
    const breakBefore = [];
    const gapBefore = [];
    let next = 0;
    for (const [index, event] of chart.chords.entries()) {
        const prior = chart.chords[index - 1];
        let gap = false;
        while (next < barriers.length && barriers[next] < event.source.start) {
            if (prior && barriers[next] >= prior.source.end)
                gap = true;
            next += 1;
        }
        gapBefore.push(gap);
        breakBefore.push(gap || !prior || prior.sectionId !== event.sectionId);
    }
    const bySignature = new Map();
    for (let start = 0; start < tokens.length; start += 1) {
        const sequence = [];
        for (let end = start; end < Math.min(start + bounds.max, tokens.length); end += 1) {
            const token = tokens[end];
            if (token === undefined || (end > start && breakBefore[end]))
                break;
            sequence.push(token);
            if (sequence.length < bounds.min)
                continue;
            const signature = canonicalSignature(sequence, chart.pitchFrame);
            let family = bySignature.get(signature);
            if (!family) {
                family = { signature, tokens: [...sequence], matches: [] };
                bySignature.set(signature, family);
            }
            family.matches.push({ start, length: sequence.length });
        }
    }
    return { windows: [...bySignature.values()], breakBefore, gapBefore };
}
function assignFamilies(windows, documentId, previous) {
    const existing = previous?.documentId === documentId ? previous : undefined;
    const bySignature = new Map(existing?.bySignature);
    let next = existing?.next ?? 1;
    const families = [];
    const recurring = windows.map((window) => ({ ...window, recurrence: nonoverlapping(window.matches).length }))
        .filter(({ recurrence }) => recurrence >= 2)
        .sort((a, b) => a.matches[0].start - b.matches[0].start ||
        b.tokens.length - a.tokens.length || compareText(a.signature, b.signature));
    for (const { signature, tokens, matches, recurrence } of recurring) {
        let id = bySignature.get(signature);
        if (!id) {
            id = `P${next++}`;
            bySignature.set(signature, id);
        }
        families.push({ id, signature, tokens, matches, recurrence, benefit: (tokens.length - 1) * (recurrence - 1) });
    }
    return { registry: { documentId, bySignature, next }, families };
}
function maskedSignature(tokens, index) {
    return JSON.stringify([index, tokens.slice(0, index), tokens.slice(index + 1)]);
}
function collectVariations(windows, families) {
    const index = new Map();
    for (const family of families) {
        if (family.tokens.length < 3)
            continue;
        for (let i = 0; i < family.tokens.length; i += 1) {
            const key = maskedSignature(family.tokens, i);
            const matched = index.get(key);
            if (matched)
                matched.push(family);
            else
                index.set(key, [family]);
        }
    }
    let checks = 0;
    const proposals = [];
    for (const window of windows) {
        if (window.tokens.length < 3)
            continue;
        const choices = [];
        const remaining = VARIATION_CHECK_LIMIT - checks;
        if (window.matches.length > remaining)
            return { proposals, limited: true };
        checks += window.matches.length;
        for (let i = 0; i < window.tokens.length; i += 1) {
            for (const family of index.get(maskedSignature(window.tokens, i)) ?? []) {
                if (++checks > VARIATION_CHECK_LIMIT)
                    return { proposals, limited: true };
                if (family.tokens[i] !== window.tokens[i])
                    choices.push({ id: family.id, differingIndex: i });
            }
        }
        if (choices.length > 0) {
            for (const match of window.matches)
                proposals.push({ match, choices });
        }
    }
    return { proposals, limited: false };
}
export function buildRoadmap(chart, { bounds = INITIAL_WINDOW, registry: previous, corrections = [] } = {}) {
    validateBounds(bounds);
    const tokens = chart.chords.slice(0, ANALYSIS_EVENT_LIMIT).map((event) => exactToken(event, chart.pitchFrame));
    const { windows, breakBefore, gapBefore } = buildWindows(chart, tokens, bounds);
    const { registry, families } = assignFamilies(windows, chart.id, previous);
    const slots = [];
    const occupied = new Uint8Array(chart.chords.length);
    const suppressed = new Uint8Array(chart.chords.length);
    const limits = [];
    const staleCorrections = [];
    const available = ({ start, length }) => {
        for (let i = start; i < start + length; i += 1)
            if (occupied[i] || suppressed[i])
                return false;
        return true;
    };
    const sectionOrder = new Map(chart.sections.map(({ id }, index) => [id, index]));
    const automaticSignatures = new Set(families.map(({ signature }) => signature));
    const confirmedFamilies = new Map();
    function confirmedFamily(events) {
        if (events.some((event, index) => index > 0 && gapBefore[event.order]))
            return undefined;
        const written = events.map((event) => exactToken(event, chart.pitchFrame));
        if (written.some((token) => token === undefined))
            return undefined;
        const supported = written;
        const signature = canonicalSignature(supported, chart.pitchFrame);
        let id = registry.bySignature.get(signature);
        if (!id) {
            id = `P${registry.next++}`;
            registry.bySignature.set(signature, id);
        }
        if (!automaticSignatures.has(signature) && !confirmedFamilies.has(signature)) {
            confirmedFamilies.set(signature, { id, signature, tokens: supported, matches: [], recurrence: 0, benefit: 0 });
        }
        return id;
    }
    function add({ start, length }, kind, options = {}) {
        const events = chart.chords.slice(start, start + length);
        const sectionId = events[0].sectionId;
        const lastSection = events.at(-1).sectionId;
        const sectionIds = sectionId === lastSection ? [sectionId] :
            chart.sections.slice(sectionOrder.get(sectionId), sectionOrder.get(lastSection) + 1).map(({ id }) => id);
        const owner = kind === 'owner' ? { provenance: 'owner', familyId: confirmedFamily(events) } : {};
        slots.push({
            id: events[0].id, sectionId, sectionIds, events, kind, ...options, ...owner, followsGap: gapBefore[start] ?? false,
        });
        occupied.fill(1, start, start + length);
    }
    const orderById = new Map(chart.chords.map((event) => [event.id, event.order]));
    for (const correction of corrections) {
        const start = orderById.get(correction.eventIds[0]);
        const length = correction.eventIds.length;
        if (correction.revisionId !== chart.revision.id || start === undefined || !length ||
            correction.eventIds.some((id, index) => chart.chords[start + index]?.id !== id) ||
            (!correction.crossesSections && chart.chords[start]?.sectionId !== chart.chords[start + length - 1]?.sectionId) ||
            !available({ start, length })) {
            staleCorrections.push(correction);
            continue;
        }
        if (correction.kind === 'dismiss')
            suppressed.fill(1, start, start + length);
        else
            add({ start, length }, 'owner');
    }
    const nested = new Set(chart.groups.flatMap((group) => group.members.flatMap((member) => member.kind === 'group' ? [member.id] : [])));
    for (const group of chart.groups) {
        if (group.provenance !== 'owner' || nested.has(group.id))
            continue;
        try {
            const events = expandGroup(chart, group.id);
            const range = { start: events[0].order, length: events.length };
            if (available(range))
                add(range, 'owner', { ownerGroupId: group.id });
        }
        catch {
            limits.push('An invalid confirmed group was left ungrouped.');
        }
    }
    const ranked = [...families].sort((a, b) => b.benefit - a.benefit ||
        b.tokens.length - a.tokens.length || a.matches[0].start - b.matches[0].start || compareText(a.signature, b.signature));
    for (const family of ranked) {
        const usable = nonoverlapping(family.matches, available);
        if (usable.length >= 2)
            for (const match of usable)
                add(match, 'repeat', { familyId: family.id });
    }
    const { proposals, limited } = collectVariations(windows, families);
    proposals.sort((a, b) => b.match.length - a.match.length || a.match.start - b.match.start);
    for (const { match, choices } of proposals) {
        if (available(match))
            add(match, 'variation', { variations: choices.map(({ id, differingIndex }) => ({
                    familyId: id, differingIndex, original: chart.chords[match.start + differingIndex],
                })) });
    }
    if (tokens.length < chart.chords.length)
        limits.push(`Search stopped after ${ANALYSIS_EVENT_LIMIT} chord events. Later events are still shown.`);
    if (limited)
        limits.push('Variation search stopped at its analysis budget. Some suggestions may be missing.');
    for (let start = 0; start < chart.chords.length;) {
        if (occupied[start]) {
            start += 1;
            continue;
        }
        let end = start + 1;
        while (end < chart.chords.length && !occupied[end] &&
            chart.chords[end].sectionId === chart.chords[start].sectionId &&
            (end >= tokens.length || (!breakBefore[end] && tokens[end] !== undefined && tokens[end - 1] !== undefined)) &&
            suppressed[end] === suppressed[start])
            end += 1;
        add({ start, length: end - start }, 'ungrouped');
        start = end;
    }
    slots.sort((a, b) => a.events[0].order - b.events[0].order);
    const firstOrder = new Map();
    for (const event of chart.chords) {
        if (!firstOrder.has(event.sectionId))
            firstOrder.set(event.sectionId, event.order);
    }
    const openingFamilies = new Set(slots.flatMap((slot) => slot.kind === 'repeat' && slot.familyId && slot.events[0].order === firstOrder.get(slot.sectionId) ? [slot.familyId] : []));
    const annotated = slots.map((slot, index) => {
        if (slot.kind !== 'ungrouped' || slot.events.some((event) => tokens[event.order] === undefined || gapBefore[event.order]))
            return slot;
        const previous = slots[index - 1];
        const next = slots[index + 1];
        if (next?.kind === 'repeat' && next.familyId && !next.followsGap && next.sectionId !== slot.sectionId && openingFamilies.has(next.familyId) && next.events[0].order === firstOrder.get(next.sectionId)) {
            return { ...slot, interpretation: 'possible-turnaround' };
        }
        if (previous?.kind === 'repeat' && next?.kind === 'repeat' && !next.followsGap && previous.sectionId === slot.sectionId && next.sectionId === slot.sectionId) {
            return { ...slot, interpretation: 'possible-transition' };
        }
        return slot;
    });
    return {
        revisionId: chart.revision.id, registry, families: [...ranked, ...confirmedFamilies.values()], slots: annotated, staleCorrections, limits,
        rhythm: chart.timing.length ? 'unassessed' : 'unknown', eventCount: chart.chords.length,
        repeatEvents: slots.reduce((total, slot) => total + (slot.kind === 'repeat' ? slot.events.length : 0), 0),
        confirmedEvents: slots.reduce((total, slot) => total + (slot.kind === 'owner' ? slot.events.length : 0), 0),
    };
}
export function conflictingOwnerSlots(roadmap, { start, length }) {
    const end = start + length;
    return roadmap.slots.filter((slot) => {
        const first = slot.events[0].order;
        const last = first + slot.events.length;
        return slot.provenance === 'owner' && first < end && start < last && (first !== start || last !== end);
    });
}
export function adoptAlternative(chart, roadmap, previous, familyId, match, confirmation = {}) {
    const family = roadmap.families.find(({ id }) => id === familyId);
    if (roadmap.revisionId !== chart.revision.id ||
        !family?.matches.some(({ start, length }) => start === match.start && length === match.length)) {
        throw new Error('This candidate is no longer available in the chart revision.');
    }
    const conflicts = conflictingOwnerSlots(roadmap, match);
    if (conflicts.length && !confirmation.replaceOwner) {
        throw new Error('Confirm replacement of overlapping owner-confirmed groupings.');
    }
    const end = match.start + match.length;
    const events = chart.chords.slice(match.start, end);
    const crosses = events[0].sectionId !== events.at(-1).sectionId;
    if (crosses && !confirmation.crossing)
        throw new Error('Confirm the grouping across section headings.');
    const ranges = [{ kind: 'group', events }];
    // Flat corrections already retain their unaffected tails. An occupied hierarchical
    // root drops out as a whole, so carry its unaffected events into the owner overlay.
    for (const slot of conflicts.filter(({ ownerGroupId }) => ownerGroupId)) {
        const before = slot.events.filter(({ order }) => order < match.start);
        const after = slot.events.filter(({ order }) => order >= end);
        if (before.length)
            ranges.push({ kind: 'group', events: before });
        if (after.length)
            ranges.push({ kind: 'group', events: after });
    }
    // Any cross-section tails inherit the confirmation of the existing owner group.
    return applyCorrection(chart, previous, ranges, true);
}
