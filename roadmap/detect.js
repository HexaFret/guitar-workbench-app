import { chordGapOffsets } from '../chart/model.js';
import { applyCorrection, expandGroup } from './groups.js';
import { canonicalSignature, exactToken, legacyWrittenSignature, legacyWrittenTokens, literalSignature, writtenAliasToken } from './signatures.js';
import { completeTokens, indexedRanges, materializeSectionEvidence, sectionStructure, STRUCTURE_LIMITS } from './structure.js';
export const DETECTOR_VERSION = 2;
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
function buildWindows(chart, tokens, bounds, rows) {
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
    function record(sequence, start) {
        const signature = canonicalSignature(sequence, chart);
        let family = bySignature.get(signature);
        if (!family) {
            family = { signature, tokens: [...sequence], matches: [] };
            bySignature.set(signature, family);
        }
        family.matches.push({ start, length: sequence.length });
    }
    for (let start = 0; start < tokens.length; start += 1) {
        const sequence = [];
        for (let end = start; end < Math.min(start + bounds.max, tokens.length); end += 1) {
            const token = tokens[end];
            if (token === undefined || (end > start && breakBefore[end]))
                break;
            sequence.push(token);
            if (sequence.length < bounds.min)
                continue;
            record(sequence, start);
        }
    }
    for (const row of rows) {
        if (row.length <= bounds.max || row.length > STRUCTURE_LIMITS.span)
            continue;
        const sequence = completeTokens(row, tokens, breakBefore);
        if (sequence)
            record(sequence, row.start);
    }
    return { windows: [...bySignature.values()], breakBefore, gapBefore };
}
function writtenEvidence(chart, matches) {
    if (chart.pitchFrame !== 'unresolved')
        return undefined;
    const byLiteral = new Map();
    for (const match of matches) {
        const symbols = chart.chords.slice(match.start, match.start + match.length).map(({ symbol }) => symbol);
        const signature = literalSignature(symbols, chart.id);
        const evidence = byLiteral.get(signature);
        if (evidence)
            evidence.matches.push(match);
        else
            byLiteral.set(signature, { signature, symbols, matches: [match] });
    }
    return [...byLiteral.values()];
}
function indexLegacyFamilies(chart, registry) {
    const byNormalized = new Map();
    if (chart.pitchFrame !== 'unresolved')
        return byNormalized;
    for (const [signature, id] of registry?.bySignature ?? []) {
        const literal = legacyWrittenTokens(signature);
        if (!literal)
            continue;
        const normalized = literal.map(writtenAliasToken);
        if (normalized.some((token) => token === undefined))
            continue;
        const key = canonicalSignature(normalized, chart);
        const ids = byNormalized.get(key);
        if (ids)
            ids.add(id);
        else
            byNormalized.set(key, new Set([id]));
    }
    return byNormalized;
}
function familyId(registry, signature, tokens, literalEvidence, legacyFamilies) {
    const current = registry.bySignature.get(signature);
    if (current)
        return current;
    const symbols = literalEvidence?.[0]?.symbols;
    // Upgrade only a literal family with unchanged comparison tokens. Alias collapses get a fresh ID.
    const legacy = legacyFamilies.get(signature)?.size === 1 && literalEvidence?.length === 1 &&
        symbols?.every((symbol, i) => symbol === tokens[i])
        ? registry.bySignature.get(legacyWrittenSignature(symbols)) : undefined;
    const id = legacy ?? `P${registry.next++}`;
    registry.bySignature.set(signature, id);
    return id;
}
function assignFamilies(windows, chart, previous) {
    const existing = previous?.documentId === chart.id ? previous : undefined;
    const registry = { documentId: chart.id, bySignature: new Map(existing?.bySignature), next: existing?.next ?? 1 };
    const legacyFamilies = indexLegacyFamilies(chart, existing);
    const families = [];
    const recurring = windows.map((window) => ({ ...window, recurrence: nonoverlapping(window.matches).length }))
        .filter(({ recurrence }) => recurrence >= 2)
        .sort((a, b) => a.matches[0].start - b.matches[0].start ||
        b.tokens.length - a.tokens.length || compareText(a.signature, b.signature));
    for (const { signature, tokens, matches, recurrence } of recurring) {
        const literalEvidence = writtenEvidence(chart, matches);
        const id = familyId(registry, signature, tokens, literalEvidence, legacyFamilies);
        families.push({ id, signature, tokens, matches, recurrence, benefit: (tokens.length - 1) * (recurrence - 1), literalEvidence });
    }
    return { registry, families, legacyFamilies };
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
/** Compare covers only for an exactly aligned section with two internal passes
 * differing at one event. Aligned section copies corroborate boundaries; the
 * recurrence inside the section supplies independent phrase evidence. */
function alignedPhraseCover(sections, ranges, rows, tokens, families, maxWindow) {
    const copies = new Map();
    for (const [id, evidence] of sections) {
        if (evidence.kind !== 'exact' || !evidence.reference)
            continue;
        const group = copies.get(evidence.reference) ?? [ranges.get(evidence.reference)];
        group.push(ranges.get(id));
        copies.set(evidence.reference, group);
    }
    if (!copies.size)
        return [];
    const byLength = new Map();
    for (const family of families) {
        const length = family.tokens.length;
        if (length > maxWindow)
            continue;
        const starts = byLength.get(length) ?? new Map();
        for (const match of family.matches)
            starts.set(match.start, family.id);
        byLength.set(length, starts);
    }
    const result = [];
    for (const group of copies.values()) {
        const reference = group[0];
        const period = reference.length / 2;
        if (!Number.isInteger(period) || period > 2 * maxWindow)
            continue;
        const differences = [];
        for (let i = 0; i < period; i++) {
            if (tokens[reference.start + i] !== tokens[reference.start + period + i])
                differences.push(i);
        }
        if (differences.length !== 1)
            continue;
        const changed = differences[0];
        const passes = group.flatMap(({ start }) => [start, start + period]);
        if (!group.some(({ start }) => rows.has(start + period)))
            continue;
        let best = [];
        let bestVotes = 0;
        let bestExact = 0;
        for (let cut = 2; cut <= period - 2; cut++) {
            // Keep the changed chord localized by matching context on both sides.
            const leftChanged = changed < cut;
            const begin = leftChanged ? 0 : cut;
            const end = leftChanged ? cut : period;
            if (changed <= begin || changed >= end - 1)
                continue;
            const left = byLength.get(cut);
            const right = byLength.get(period - cut);
            if (!left || !right)
                continue;
            const votes = passes.filter(start => rows.has(start + cut)).length;
            if (votes <= passes.length / 2)
                continue;
            const exactLength = leftChanged ? period - cut : cut;
            if (votes < bestVotes || (votes === bestVotes && exactLength < bestExact))
                continue;
            const cover = [];
            for (const start of passes) {
                const first = left.get(start);
                const second = right.get(start + cut);
                if (!first || !second)
                    break;
                cover.push({ start, length: cut, familyId: first }, { start: start + cut, length: period - cut, familyId: second });
            }
            if (cover.length !== passes.length * 2)
                continue;
            // A tied boundary has no independent justification over the row cover.
            best = votes === bestVotes && exactLength === bestExact ? [] : cover;
            bestVotes = votes;
            bestExact = exactLength;
        }
        result.push(...best);
    }
    return result;
}
export function buildRoadmap(chart, { bounds = INITIAL_WINDOW, registry: previous, corrections = [], selection = 'compression' } = {}) {
    validateBounds(bounds);
    const tokens = chart.chords.slice(0, ANALYSIS_EVENT_LIMIT).map((event) => exactToken(event, chart.pitchFrame));
    const rowRanges = selection === 'evidence' ? indexedRanges(chart).rows : [];
    const { windows, breakBefore, gapBefore } = buildWindows(chart, tokens, bounds, rowRanges);
    const { registry, families, legacyFamilies } = assignFamilies(windows, chart, previous);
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
        const signature = canonicalSignature(supported, chart);
        const literalEvidence = writtenEvidence(chart, [{ start: events[0].order, length: events.length }]);
        const id = familyId(registry, signature, supported, literalEvidence, legacyFamilies);
        if (!automaticSignatures.has(signature)) {
            const prior = confirmedFamilies.get(signature);
            const matches = [...(prior?.literalEvidence?.flatMap((evidence) => evidence.matches) ?? []),
                ...(literalEvidence?.flatMap((evidence) => evidence.matches) ?? [])];
            confirmedFamilies.set(signature, { id, signature, tokens: supported, matches: [], recurrence: 0, benefit: 0,
                literalEvidence: writtenEvidence(chart, matches) });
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
    const definitions = new Map();
    const orderById = new Map(chart.chords.map((event) => [event.id, event.order]));
    for (const correction of corrections) {
        const start = orderById.get(correction.eventIds[0]);
        const length = correction.eventIds.length;
        if (correction.revisionId !== chart.revision.id || (correction.format && correction.format !== chart.format) ||
            start === undefined || !length ||
            correction.eventIds.some((id, index) => chart.chords[start + index]?.id !== id) ||
            (!correction.crossesSections && chart.chords[start]?.sectionId !== chart.chords[start + length - 1]?.sectionId) ||
            !available({ start, length })) {
            staleCorrections.push(correction);
            continue;
        }
        if (correction.kind === 'dismiss')
            suppressed.fill(1, start, start + length);
        else {
            add({ start, length }, 'owner');
            const slot = slots.at(-1);
            if (correction.teach && slot.familyId && slot.sectionIds.length === 1 && start + length <= tokens.length) {
                definitions.set(slot.familyId, { start, length });
            }
        }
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
    const structural = selection === 'evidence' ? sectionStructure(chart, tokens, breakBefore, available) : undefined;
    const sections = structural && materializeSectionEvidence(structural, (signature) => {
        const id = registry.bySignature.get(signature) ?? `S${registry.next++}`;
        registry.bySignature.set(signature, id);
        return id;
    });
    if (structural?.skipped)
        limits.push(`${structural.skipped} sections exceeded the analysis span or event limit.`);
    if (structural?.limited)
        limits.push('Section variation comparisons stopped at their analysis budget.');
    if (rowRanges.some(({ length }) => length > STRUCTURE_LIMITS.span)) {
        limits.push('Some chord rows exceeded the phrase analysis span limit.');
    }
    // Collect before occupying: conflicting candidates, including self-overlaps,
    // must never depend on definition order. Fall back atomically at the budget.
    const candidates = [];
    let work = 0;
    scan: for (const [familyId, pattern] of definitions) {
        for (let start = 0; start + pattern.length <= tokens.length; start++) {
            let offset = 0;
            while (offset < pattern.length) {
                if (++work > VARIATION_CHECK_LIMIT)
                    break scan;
                const at = start + offset;
                if (occupied[at] || suppressed[at] || (offset > 0 && breakBefore[at]) ||
                    tokens[at] !== tokens[pattern.start + offset])
                    break;
                offset++;
            }
            if (offset === pattern.length)
                candidates.push({ start, length: offset, familyId });
        }
    }
    if (work > VARIATION_CHECK_LIMIT)
        limits.push('Confirmed pattern search exceeded its comparison budget.');
    else {
        candidates.sort((a, b) => a.start - b.start);
        let priorEnd = 0;
        let ambiguous = false;
        for (const [i, candidate] of candidates.entries()) {
            const end = candidate.start + candidate.length;
            if (candidate.start < priorEnd || (candidates[i + 1]?.start ?? Infinity) < end)
                ambiguous = true;
            else
                add(candidate, 'repeat', { familyId: candidate.familyId });
            priorEnd = Math.max(priorEnd, end);
        }
        if (ambiguous)
            limits.push('Overlapping confirmed pattern matches were left to the existing roadmap.');
    }
    const ranked = [...families].sort((a, b) => b.benefit - a.benefit ||
        b.tokens.length - a.tokens.length || a.matches[0].start - b.matches[0].start || compareText(a.signature, b.signature));
    if (structural && sections) {
        const rowLengths = new Map(rowRanges.map(({ start, length }) => [start, length]));
        for (const phrase of alignedPhraseCover(sections, structural.sections, rowLengths, tokens, families, bounds.max)) {
            if (available(phrase))
                add(phrase, 'repeat', { familyId: phrase.familyId });
        }
        const aligned = ranked.map((family) => ({
            family,
            matches: family.matches.filter(({ start, length }) => rowLengths.get(start) === length && available({ start, length })),
        })).filter(({ matches }) => matches.length >= 2)
            .sort((a, b) => b.matches[0].length - a.matches[0].length || b.matches.length - a.matches.length ||
            a.matches[0].start - b.matches[0].start || compareText(a.family.signature, b.family.signature));
        for (const { family, matches } of aligned) {
            const usable = matches.filter(available);
            if (usable.length >= 2)
                for (const match of usable)
                    add(match, 'repeat', { familyId: family.id });
        }
        // Preserve intact row candidates within related multi-row sections before using internal repeats.
        // This is a presentation boundary. It asserts neither exact phrase recurrence nor rhythmic timing.
        for (const row of rowRanges) {
            const sectionId = chart.chords[row.start].sectionId;
            const evidence = sections.get(sectionId);
            if (evidence?.familyId && row.length < structural.sections.get(sectionId).length &&
                available(row) && completeTokens(row, tokens, breakBefore))
                add(row, 'ungrouped', { rowCandidate: true });
        }
    }
    for (const family of ranked) {
        const usable = nonoverlapping(family.matches, available);
        if (usable.length >= 2)
            for (const match of usable)
                add(match, 'repeat', { familyId: family.id });
    }
    const { proposals, limited } = collectVariations(structural ? windows.filter(({ tokens }) => tokens.length <= bounds.max) : windows, structural ? families.filter(({ tokens }) => tokens.length <= bounds.max) : families);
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
        structure: structural && sections ? {
            sections, transposed: structural.transposed, ranges: structural.sections,
            candidateCount: structural.candidateCount, comparisons: structural.comparisons,
        } : undefined,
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
    return confirmRange(chart, roadmap, previous, match, confirmation);
}
export function confirmRange(chart, roadmap, previous, match, confirmation = {}) {
    if (roadmap.revisionId !== chart.revision.id || !Number.isInteger(match.start) || !Number.isInteger(match.length) ||
        match.start < 0 || match.length < 1 || match.start + match.length > chart.chords.length) {
        throw new Error('Choose valid first and last chords in this chart revision.');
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
    const ranges = [{ kind: 'group', events, teach: true }];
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
