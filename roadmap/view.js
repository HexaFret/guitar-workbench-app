import { adoptAlternative, buildRoadmap, conflictingOwnerSlots } from './detect.js';
import { applyCorrection } from './groups.js';
const PAGE_SIZE = 20;
function node(tag, text = '', className) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className)
        el.className = className;
    return el;
}
function button(label, action, className) {
    const el = node('button', label, className);
    el.type = 'button';
    el.addEventListener('click', action);
    return el;
}
const sequence = (events) => events.map((event) => event.symbol).join(' · ');
const notices = {
    'possible-transition': 'Possible transition',
    'possible-turnaround': 'Possible turnaround',
};
function slotLabel(slot) {
    if (slot.kind === 'owner')
        return slot.familyId ? `${slot.familyId} · Confirmed group` : 'Confirmed group';
    if (slot.familyId)
        return `${slot.familyId} · Exact repeat`;
    if (slot.kind === 'variation')
        return `Possible variation · ${slot.variations.map(({ familyId }) => familyId).join(' / ')}`;
    return slot.interpretation ? notices[slot.interpretation] : 'Ungrouped';
}
export function createRoadmapView(host, { onMode, onSource, lineOf, relationshipOf, renderChord }) {
    const chooser = node('select');
    chooser.add(new Option('Learn', 'learn'));
    chooser.add(new Option('Recognize', 'recognize'));
    chooser.add(new Option('Recall', 'recall'));
    const label = node('label', 'Learning mode');
    label.append(chooser);
    const heading = node('h2', 'Harmonic Roadmap');
    host.setAttribute('aria-labelledby', 'harmonic-roadmap-heading');
    heading.id = 'harmonic-roadmap-heading';
    const header = node('header', '', 'roadmap-header');
    header.append(heading, label);
    const overview = node('p', '', 'roadmap-overview');
    const warning = node('p', '', 'roadmap-warning');
    warning.setAttribute('role', 'status');
    const vocabulary = node('div', '', 'roadmap-vocabulary');
    const layout = node('div', '', 'roadmap-layout');
    const timeline = node('div', '', 'roadmap-timeline');
    const detail = node('section', '', 'roadmap-detail');
    detail.setAttribute('aria-label', 'Selected occurrence');
    layout.append(timeline, detail);
    const alternatives = node('details', '', 'roadmap-alternatives');
    const alternativeBody = node('div');
    alternatives.append(node('summary', 'Alternative exact groupings'), alternativeBody);
    host.append(header, overview, warning, vocabulary, layout, alternatives);
    let chart;
    let roadmap;
    let registry;
    let corrections = [];
    let mode = 'learn';
    let selected;
    let revealed = false;
    let alternatePage = 0;
    let correctionError = '';
    let inspected;
    function describe(events, names = mode === 'learn') {
        const relationships = events.map(relationshipOf).join(' · ');
        return names ? `${sequence(events)} | ${relationships}` : relationships;
    }
    function appendChordDetails(events) {
        const list = node('ul', '', 'roadmap-chord-details');
        for (const event of events) {
            const item = node('li');
            item.append(renderChord(event));
            list.append(item);
        }
        detail.append(list);
    }
    function appendReveal(label) {
        detail.append(button(revealed ? `Conceal ${label}` : `Reveal ${label}`, () => {
            revealed = !revealed;
            renderDetail();
            detail.querySelector('button')?.focus();
        }));
    }
    function selectedSlot() {
        return roadmap.slots.find(({ events }) => events.some(({ id }) => id === selected));
    }
    function select(events) {
        selected = events[0]?.id;
        inspected = undefined;
        revealed = false;
        correctionError = '';
        renderTimeline();
        renderDetail();
        detail.querySelector('h3')?.focus();
    }
    function renderVocabulary() {
        vocabulary.replaceChildren();
        const byFamily = new Map();
        for (const slot of roadmap.slots) {
            if (!slot.familyId)
                continue;
            const grouped = byFamily.get(slot.familyId);
            if (grouped)
                grouped.push(slot);
            else
                byFamily.set(slot.familyId, [slot]);
        }
        const list = node('ul');
        for (const [id, occurrences] of [...byFamily].sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))) {
            const confirmed = occurrences.filter(({ provenance }) => provenance === 'owner').length;
            const count = occurrences.length;
            const example = occurrences[0];
            const li = node('li');
            const countLabel = count === 1 ? '1 occurrence' : `${count} occurrences`;
            li.append(button(`${id} · ${countLabel}${confirmed ? ` · ${confirmed} confirmed` : ''}`, () => select(example.events), 'roadmap-family'));
            if (mode !== 'recall')
                li.append(node('span', describe(example.events), 'roadmap-sequence'));
            list.append(li);
        }
        vocabulary.append(node('h3', 'Progression vocabulary'), list);
        if (!byFamily.size)
            vocabulary.append(node('p', 'No progression selected for the primary roadmap.'));
    }
    function renderTimeline() {
        timeline.replaceChildren();
        const sections = new Map(chart.sections.map((section, index) => [section.id, {
                panel: node('div', '', 'roadmap-section'),
                heading: node('h3', mode === 'learn' ? section.label ?? 'Unlabeled section' : `Section ${index + 1}`),
                named: section.heading !== undefined,
            }]));
        for (let index = 0; index < roadmap.slots.length;) {
            const slot = roadmap.slots[index];
            const run = [slot];
            let next = index + 1;
            while (slot.kind === 'repeat' && roadmap.slots[next]?.kind === 'repeat' &&
                roadmap.slots[next]?.familyId === slot.familyId &&
                roadmap.slots[next]?.sectionId === slot.sectionId && !roadmap.slots[next].followsGap) {
                run.push(roadmap.slots[next]);
                next += 1;
            }
            const card = node('div', '', 'roadmap-slot');
            card.append(node('strong', slotLabel(slot) + (run.length > 1 ? ` ×${run.length}` : '')));
            if (mode !== 'recall') {
                const preview = describe(slot.events.slice(0, 16));
                card.append(node('p', preview + (slot.events.length > 16 ? ' …' : ''), 'roadmap-sequence'));
            }
            const actions = node('div', '', 'roadmap-slot-actions');
            for (const [offset, occurrence] of run.entries()) {
                const control = button(run.length > 1 ? `Occurrence ${offset + 1}` : `Inspect line ${lineOf(occurrence.events[0])}`, () => select(occurrence.events));
                control.setAttribute('aria-pressed', String(occurrence.events.some(({ id }) => id === selected)));
                actions.append(control);
            }
            card.append(actions);
            sections.get(slot.sectionId).panel.append(card);
            for (const sectionId of slot.sectionIds.slice(1)) {
                sections.get(sectionId).panel.append(button(slot.familyId ? `Continue ${slot.familyId} · Confirmed group` : 'Continue confirmed group', () => select(slot.events), 'roadmap-continuation'));
            }
            index = next;
        }
        for (const { panel, heading, named } of sections.values()) {
            if (named || panel.childElementCount) {
                panel.prepend(heading);
                timeline.append(panel);
            }
        }
        if (!roadmap.slots.length)
            timeline.append(node('p', 'No chord events to show.'));
    }
    function changeBoundaries(ranges, confirmed) {
        try {
            corrections = applyCorrection(chart, corrections, ranges, confirmed);
            correctionError = '';
            revealed = false;
            refresh();
            detail.querySelector('h3')?.focus();
        }
        catch (error) {
            correctionError = error instanceof Error ? error.message : 'Correction could not be applied.';
            detail.querySelector('.roadmap-correction-error').textContent = correctionError;
        }
    }
    function renderCorrections(slot) {
        const controls = node('details', '', 'roadmap-corrections');
        controls.append(node('summary', 'Edit boundaries'));
        const events = slot.events;
        const next = roadmap.slots[roadmap.slots.indexOf(slot) + 1];
        const confirm = node('input');
        confirm.type = 'checkbox';
        const confirmLabel = node('label', 'Confirm grouping across section headings');
        confirmLabel.prepend(confirm);
        const sectionIds = [...new Set([...events, ...(next?.events ?? [])].map(({ sectionId }) => sectionId))];
        const sectionNames = sectionIds.map((sectionId) => {
            const index = chart.sections.findIndex(({ id }) => id === sectionId);
            const section = chart.sections[index];
            return mode === 'learn' && section?.label ? section.label : `Section ${index + 1}`;
        });
        if (sectionNames.length > 1)
            controls.append(node('p', `Boundary sections: ${sectionNames.join(' → ')}`));
        const split = node('select');
        for (let n = 1; n < events.length; n += 1)
            split.add(new Option(String(n), String(n)));
        const splitLabel = node('label', 'Split after event');
        splitLabel.append(split);
        const group = (entries) => ({ kind: 'group', events: entries });
        const actions = node('div', '', 'roadmap-slot-actions');
        if (events.length > 1) {
            controls.append(splitLabel);
            actions.append(button('Split', () => changeBoundaries([
                group(events.slice(0, Number(split.value))), group(events.slice(Number(split.value))),
            ], confirm.checked)));
        }
        if (next) {
            actions.append(button('Join with next', () => changeBoundaries([group([...events, ...next.events])], confirm.checked)));
            if (events.length > 1)
                actions.append(button('Move boundary left', () => changeBoundaries([
                    group(events.slice(0, -1)), group([events.at(-1), ...next.events]),
                ], confirm.checked)));
            if (next.events.length > 1)
                actions.append(button('Move boundary right', () => changeBoundaries([
                    group([...events, next.events[0]]), group(next.events.slice(1)),
                ], confirm.checked)));
        }
        if (slot.kind !== 'ungrouped') {
            actions.append(button('Dismiss grouping', () => changeBoundaries([{ kind: 'dismiss', events }], confirm.checked)));
        }
        controls.append(confirmLabel, actions);
        const error = node('p', correctionError, 'roadmap-correction-error');
        error.setAttribute('role', 'status');
        controls.append(error);
        return controls;
    }
    function renderDetail() {
        detail.replaceChildren();
        if (inspected) {
            renderCandidate(inspected.familyId, inspected.match);
            return;
        }
        const slot = selectedSlot();
        if (!slot) {
            detail.append(node('p', 'Select an occurrence to inspect it.'));
            return;
        }
        const title = node('h3', slotLabel(slot));
        title.tabIndex = -1;
        const events = slot.events;
        const range = `Lines ${lineOf(events[0])}–${lineOf(events.at(-1))} · ${events.length} ${events.length === 1 ? 'event' : 'events'}`;
        detail.append(title, node('p', range));
        if (mode !== 'recall' || revealed) {
            detail.append(node('p', describe(events, mode === 'learn' || revealed), 'roadmap-sequence'));
            for (const variation of slot.variations ?? []) {
                const expected = mode === 'learn' || revealed ? variation.original.symbol : relationshipOf(variation.original);
                detail.append(node('p', `${variation.familyId}: event ${variation.differingIndex + 1} is ${expected}.`));
            }
        }
        if (mode !== 'learn')
            appendReveal('occurrence');
        if (mode === 'learn')
            detail.append(button('Show chart source', () => onSource(events)));
        if (mode === 'learn' || revealed) {
            if (mode !== 'learn') {
                const lines = node('ul');
                for (const event of events)
                    lines.append(node('li', `Line ${lineOf(event)} · ${event.symbol}`));
                detail.append(lines);
            }
            appendChordDetails(events);
        }
        detail.append(renderCorrections(slot));
    }
    function renderAlternatives() {
        alternativeBody.replaceChildren();
        if (!alternatives.open)
            return;
        const candidates = roadmap.families.filter(({ matches }) => matches.length > 0);
        const displayed = candidates.slice(alternatePage * PAGE_SIZE, (alternatePage + 1) * PAGE_SIZE);
        for (const family of displayed) {
            const entry = node('details');
            const example = chart.chords.slice(family.matches[0].start, family.matches[0].start + family.tokens.length);
            entry.append(node('summary', familyTitle(family) + (mode !== 'recall' ? ` · ${describe(example)}` : '')));
            entry.addEventListener('toggle', () => {
                if (!entry.open || entry.childElementCount > 1)
                    return;
                const list = node('ul');
                for (const match of family.matches) {
                    const events = chart.chords.slice(match.start, match.start + match.length);
                    const chosen = roadmap.slots.find((slot) => slot.events[0]?.order === match.start &&
                        slot.events.length === match.length && slot.familyId === family.id);
                    const status = chosen?.provenance === 'owner' ? 'Owner confirmed' : chosen ? 'Primary' : 'Alternative';
                    const item = node('li');
                    item.append(button(`Lines ${lineOf(events[0])}–${lineOf(events.at(-1))} · ${status}`, () => chosen?.provenance === 'owner' ? select(chosen.events) : inspectAlternative(family.id, match)));
                    list.append(item);
                }
                entry.append(list);
            });
            alternativeBody.append(entry);
        }
        if (!displayed.length)
            alternativeBody.append(node('p', 'No recurring candidates.'));
        if (alternatePage > 0)
            alternativeBody.append(button('Previous candidates', () => { alternatePage -= 1; renderAlternatives(); }));
        if (candidates.length > (alternatePage + 1) * PAGE_SIZE) {
            alternativeBody.append(button('More candidates', () => { alternatePage += 1; renderAlternatives(); }));
        }
    }
    function familyTitle(family) {
        return `${family.id} · ${family.recurrence} nonoverlapping · ${family.matches.length} matches`;
    }
    function inspectAlternative(familyId, match) {
        inspected = { familyId, match };
        selected = chart.chords[match.start]?.id;
        revealed = false;
        correctionError = '';
        renderTimeline();
        renderDetail();
        detail.querySelector('h3')?.focus();
    }
    function renderCandidate(familyId, match) {
        const events = chart.chords.slice(match.start, match.start + match.length);
        const title = node('h3', `Automatic candidate ${familyId}`);
        title.tabIndex = -1;
        detail.append(title, node('p', `Lines ${lineOf(events[0])}–${lineOf(events.at(-1))} · ${events.length} events`));
        if (mode !== 'recall' || revealed)
            detail.append(node('p', describe(events, mode === 'learn' || revealed), 'roadmap-sequence'));
        if (mode !== 'learn')
            appendReveal('candidate');
        if (mode === 'learn')
            detail.append(button('Show candidate source', () => onSource(events)));
        if (mode === 'learn' || revealed)
            appendChordDetails(events);
        const confirmed = node('input');
        confirmed.type = 'checkbox';
        if (conflictingOwnerSlots(roadmap, match).length) {
            const label = node('label', 'Confirm replacement of overlapping owner-confirmed groupings');
            label.prepend(confirmed);
            detail.append(label);
        }
        const crossing = node('input');
        crossing.type = 'checkbox';
        if (events[0].sectionId !== events.at(-1).sectionId) {
            const label = node('label', 'Confirm grouping across section headings');
            label.prepend(crossing);
            detail.append(label);
        }
        const error = node('p', '', 'roadmap-correction-error');
        error.setAttribute('role', 'status');
        detail.append(button('Adopt candidate', () => {
            try {
                corrections = adoptAlternative(chart, roadmap, corrections, familyId, match, {
                    crossing: crossing.checked, replaceOwner: confirmed.checked,
                });
                inspected = undefined;
                revealed = false;
                correctionError = '';
                refresh();
                detail.querySelector('h3')?.focus();
            }
            catch (cause) {
                error.textContent = cause instanceof Error ? cause.message : 'Candidate could not be adopted.';
            }
        }), error);
    }
    function render() {
        const frame = chart.pitchFrame === 'unresolved' ? 'Written matches within this chart' : `Exact matches · ${chart.pitchFrame} frame`;
        overview.textContent = `${frame} · Rhythm ${roadmap.rhythm} · ${roadmap.eventCount} chord events · ${roadmap.slots.length} roadmap slots · ${roadmap.repeatEvents} events in exact repeats` +
            (roadmap.confirmedEvents ? ` · ${roadmap.confirmedEvents} events in confirmed groups` : '');
        warning.textContent = [...roadmap.limits,
            ...(roadmap.staleCorrections.length ? [`${roadmap.staleCorrections.length} stale corrections from an earlier source revision or invalid reference are inactive.`] : []),
        ].join(' ');
        renderVocabulary();
        renderTimeline();
        renderDetail();
        renderAlternatives();
    }
    function refresh() {
        roadmap = buildRoadmap(chart, { registry, corrections });
        registry = roadmap.registry;
        selected = selectedSlot() ? selected : roadmap.slots[0]?.events[0]?.id;
        render();
    }
    chooser.addEventListener('change', () => {
        const top = header.getBoundingClientRect().top;
        mode = chooser.value;
        revealed = false;
        correctionError = '';
        onMode(mode);
        render();
        window.scrollBy(0, header.getBoundingClientRect().top - top);
    });
    alternatives.addEventListener('toggle', renderAlternatives);
    return {
        refreshPresentation() { render(); },
        load(next) {
            chart = next;
            inspected = undefined;
            alternatePage = 0;
            revealed = false;
            correctionError = '';
            host.hidden = false;
            refresh();
        },
    };
}
