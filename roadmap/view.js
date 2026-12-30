import { chordGapOffsets } from '../chart/model.js';
import { adoptAlternative, buildRoadmap, confirmRange, conflictingOwnerSlots } from './detect.js';
import { canonicalSignature, exactToken } from './signatures.js';
import { applyCorrection } from './groups.js';
const PAGE_SIZE = 5;
const EVENT_PAGE_SIZE = 32;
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
export function createRoadmapView(host, { onMode, onSource, lineOf, hasKey, relationshipOf, vocabularyNumbers, printFacts, renderChord }) {
    const nameChoice = node('select');
    nameChoice.add(new Option('On chart', 'written'));
    nameChoice.add(new Option('Actual chords', 'actual'));
    const nameLabel = node('label', 'Chord names');
    nameLabel.append(nameChoice);
    nameChoice.addEventListener('change', () => { render(); nameChoice.focus(); });
    function displayName(event) {
        const chord = event.sounding?.chord;
        if (nameChoice.value !== 'actual' || chart.pitchFrame !== 'sounding')
            return event.symbol;
        return chord ? chord.root + chord.suffix + (chord.bass ? '/' + chord.bass : '') : event.symbol + ' (as written)';
    }
    const displaySequence = (events) => events.map(displayName).join(' · ');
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
    const reference = node('details');
    const inspections = node('div', '', 'section-inspections');
    reference.append(node('summary', 'Section details and map counts'), overview, inspections);
    const context = node('p', '', 'roadmap-context');
    const timeline = node('div', '', 'roadmap-timeline');
    timeline.tabIndex = 0;
    timeline.setAttribute('role', 'region');
    timeline.setAttribute('aria-label', 'Phrase map in song order');
    const detail = node('section', '', 'roadmap-detail');
    detail.setAttribute('aria-label', 'Selected occurrence');
    const alternatives = node('details', '', 'roadmap-alternatives');
    const alternativeBody = node('div');
    alternatives.append(node('summary', 'Roadmap diagnostics'), node('h3', 'Alternative exact groupings'), node('p', 'These exact chord-sequence matches can start mid-phrase or cross a phrase boundary. In written-chord mode they compare the chords as written.'), alternativeBody);
    host.append(header, context, warning, timeline, vocabulary, detail, reference, alternatives);
    let chart;
    let roadmap;
    let registry;
    let corrections = [];
    let mode = 'learn';
    let selected;
    let revealed = false;
    let alternatePage = 0;
    let eventPage = 0;
    let correctionError = '';
    const sectionFamilies = new Map();
    const familyOrder = new Map();
    function familyTone(id) {
        return String(familyOrder.get(id) % 7);
    }
    function familyLabel(id) {
        let index = familyOrder.get(id);
        if (index === undefined) {
            index = familyOrder.size;
            familyOrder.set(id, index);
        }
        let label = '';
        for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
            label = String.fromCharCode(65 + (n - 1) % 26) + label;
        }
        return label;
    }
    const occurrenceNames = new Map();
    const familyNames = new Map();
    function nameOf(slot) {
        if (mode !== 'learn')
            return undefined;
        return occurrenceNames.get(slot.events[0].id)?.name ?? (slot.familyId ? familyNames.get(slot.familyId) : undefined);
    }
    function slotLabel(slot) {
        if (slot.kind === 'owner') {
            const status = slot.familyId ? `${familyLabel(slot.familyId)} · Confirmed group` : 'Confirmed group';
            const name = nameOf(slot);
            return name ? `${status} · ${name}` : status;
        }
        if (slot.familyId)
            return [familyLabel(slot.familyId), 'Exact repeat', nameOf(slot)].filter(Boolean).join(' · ');
        if (nameOf(slot))
            return nameOf(slot);
        if (slot.kind === 'variation')
            return `Possible variation · ${slot.variations.map(({ familyId }) => familyLabel(familyId)).join(' / ')}`;
        return slot.interpretation ? notices[slot.interpretation] : slot.rowCandidate ? 'Row-aligned phrase candidate' : 'Ungrouped';
    }
    const expanded = new Set();
    let inspectedSection;
    let inspected;
    function describe(events, names = mode === 'learn') {
        const preview = events.slice(0, EVENT_PAGE_SIZE);
        const suffix = events.length > preview.length ? ' …' : '';
        if (!hasKey() || chart.pitchFrame === 'unresolved')
            return names ? displaySequence(preview) + suffix : '';
        const relationships = preview.map(relationshipOf).join(' · ') + suffix;
        return names ? `${displaySequence(preview)}${suffix} | ${relationships}` : relationships;
    }
    function appendChordDetails(events) {
        const list = node('ul', '', 'roadmap-chord-details');
        const lastPage = Math.max(0, Math.ceil(events.length / EVENT_PAGE_SIZE) - 1);
        eventPage = Math.min(lastPage, eventPage);
        const start = eventPage * EVENT_PAGE_SIZE;
        const page = events.slice(start, start + EVENT_PAGE_SIZE);
        for (const event of page) {
            const item = node('li');
            item.append(renderChord(event));
            list.append(item);
        }
        detail.append(list);
        if (lastPage) {
            const nav = node('div', '', 'roadmap-event-pages');
            nav.append(node('p', `Events ${start + 1}–${start + page.length} of ${events.length}`));
            for (const [label, offset] of [['Previous events', -1], ['Next events', 1]]) {
                const control = button(label, () => {
                    eventPage += offset;
                    renderDetail();
                    const buttons = [...detail.querySelectorAll('.roadmap-event-pages button')];
                    (buttons.find((item) => item.textContent === label && !item.disabled) ??
                        buttons.find((item) => !item.disabled))?.focus();
                });
                control.disabled = offset === -1 ? eventPage === 0 : eventPage === lastPage;
                nav.append(control);
            }
            detail.append(nav);
        }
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
        eventPage = 0;
        inspected = undefined;
        inspectedSection = undefined;
        revealed = false;
        correctionError = '';
        renderTimeline();
        renderDetail();
        detail.querySelector('h3')?.focus();
    }
    function renderVocabulary(target = vocabulary, paper = false) {
        target.replaceChildren();
        const byFamily = new Map();
        for (const slot of roadmap.slots) {
            const key = slot.familyId ?? (slot.kind === 'owner' && mode === 'learn' ? slot.id : undefined);
            if (!key)
                continue;
            const grouped = byFamily.get(key);
            if (grouped)
                grouped.push(slot);
            else
                byFamily.set(key, [slot]);
        }
        const list = node('ul');
        for (const [id, occurrences] of byFamily) {
            const example = occurrences[0];
            const li = node('li');
            if (example.familyId)
                li.dataset.tone = familyTone(id);
            const name = occurrences.length === 1 ? nameOf(example) : mode === 'learn' && familyNames.get(id);
            const label = example.familyId ? [familyLabel(id), name].filter(Boolean).join(' · ') : name || 'Confirmed group';
            const title = `${label} ×${occurrences.length}`;
            li.append(paper ? node('strong', title, 'paper-key') :
                button(title, () => select(example.events), 'roadmap-family'));
            if (mode !== 'recall') {
                const columns = node('div', '', 'vocabulary-chords');
                for (const event of paper ? example.events : example.events.slice(0, EVENT_PAGE_SIZE)) {
                    const column = node('div', '', 'vocabulary-chord');
                    if (mode === 'learn')
                        column.append(node('strong', displayName(event)));
                    for (const { style, text } of vocabularyNumbers(event)) {
                        const annotation = node('small', text);
                        // Leave the scale degree and parenthetical bass intact.
                        const parts = /^([#b]*(?:[ivIV]+|[1-7]))([^ (]*)(.*)$/u.exec(text);
                        if (parts && /\d/u.test(parts[2])) {
                            annotation.replaceChildren(parts[1]);
                            for (const part of parts[2].split(/(\d+)/u)) {
                                annotation.append(/^\d+$/u.test(part) ? node('sup', part) : part);
                            }
                            annotation.append(parts[3]);
                        }
                        annotation.setAttribute('role', 'group');
                        annotation.setAttribute('aria-label', style === 'roman' ? 'Roman numeral' : 'Nashville number');
                        column.append(annotation);
                    }
                    if (column.childElementCount)
                        columns.append(column);
                }
                if (columns.childElementCount) {
                    if (!paper && example.events.length > EVENT_PAGE_SIZE)
                        columns.append('…');
                    li.append(columns);
                }
            }
            list.append(li);
        }
        target.append(node('h3', 'Progression vocabulary'), list);
        if (!byFamily.size)
            target.append(node('p', 'No progression selected for the primary roadmap.'));
    }
    // Associate screen tiles with their source events without copying chord text into attributes.
    const tileSlots = new WeakMap();
    function renderTimeline() {
        const scrollLeft = timeline.scrollLeft;
        timeline.replaceChildren();
        inspections.replaceChildren();
        const sections = new Map(chart.sections.map((section, index) => [section.id, {
                strip: node('div', '', 'phrase-strip'),
                panel: node('div'),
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
            const strip = sections.get(slot.sectionId).strip;
            const name = nameOf(slot);
            const compact = slot.familyId ? [familyLabel(slot.familyId), name].filter(Boolean).join(' · ') : name || slotLabel(slot);
            const tile = button(compact + (run.length > 1 ? ` ×${run.length}` : ''), () => select(slot.events), 'phrase-tile');
            tile.title = slotLabel(slot);
            tile.setAttribute('aria-pressed', String(!inspectedSection && !inspected &&
                run.some(group => group.events.some(event => event.id === selected))));
            if (slot.familyId) {
                tile.dataset.tone = familyTone(slot.familyId);
            }
            if (slot.kind === 'variation' || slot.interpretation)
                tile.classList.add('phrase-exception');
            tileSlots.set(tile, slot);
            strip.append(tile);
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
                sections.get(sectionId).strip.append(button(slot.familyId ? `Continue ${familyLabel(slot.familyId)}` : 'Continue confirmed group', () => select(slot.events), 'roadmap-continuation'));
            }
            index = next;
        }
        for (const [id, { strip, panel, heading, named }] of sections) {
            if (!named && !strip.childElementCount)
                continue;
            const evidence = roadmap.structure?.sections.get(id);
            const transposed = roadmap.structure?.transposed.get(id);
            const range = roadmap.structure?.ranges.get(id);
            const section = node('section', '', 'roadmap-section');
            if (sections.size === 1 && !named) {
                section.classList.add('roadmap-whole-chart');
                section.setAttribute('aria-label', 'Whole chart');
            }
            else
                section.append(heading);
            if (strip.childElementCount) {
                if (heading.parentElement === section) {
                    const start = node('div', '', 'section-start');
                    start.append(heading, strip.firstElementChild);
                    section.append(start);
                }
                section.append(strip);
                timeline.append(section);
            }
            const controls = node('div', '', 'section-inspection');
            const sectionName = heading.textContent;
            controls.setAttribute('role', 'group');
            controls.setAttribute('aria-label', sectionName);
            controls.append(node('strong', sectionName));
            if (evidence || transposed) {
                const label = evidence?.familyId
                    ? `Section family ${sectionFamilies.get(evidence.familyId)} · ${evidence.kind === 'exact' ? 'Exact section repeat' : evidence.kind === 'variant' ? 'Section variant' : 'Section reference'}`
                    : evidence?.kind === 'ambiguous' ? 'Competing section interpretations' : 'Transposed section match';
                const inspect = button(label, () => {
                    inspected = undefined;
                    inspectedSection = id;
                    eventPage = 0;
                    selected = range ? chart.chords[range.start]?.id : undefined;
                    revealed = false;
                    renderTimeline();
                    renderDetail();
                    detail.querySelector('h3')?.focus();
                });
                inspect.setAttribute('aria-pressed', String(inspectedSection === id));
                controls.append(inspect);
                if (mode !== 'recall' && evidence?.kind === 'variant') {
                    const labels = { insert: 'Insertion', omit: 'Omission', substitute: 'Substitution' };
                    const cues = [...new Set((evidence.edits ?? []).map(edit => labels[edit.kind]))];
                    if (evidence.possibleTurnaround)
                        cues.push('Possible turnaround');
                    controls.append(node('span', cues.join(' · '), 'section-exceptions'));
                }
            }
            if (panel.childElementCount) {
                const phrases = node('details', '', 'roadmap-phrases');
                const count = panel.childElementCount;
                phrases.open = expanded.has(id);
                const summary = node('summary', `${count} ${count === 1 ? 'phrase group' : 'phrase groups'}`);
                phrases.append(summary, panel);
                summary.addEventListener('click', () => {
                    if (phrases.open)
                        expanded.delete(id);
                    else
                        expanded.add(id);
                });
                controls.append(phrases);
            }
            if (controls.childElementCount > 1)
                inspections.append(controls);
        }
        timeline.scrollLeft = scrollLeft;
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
    let barriers = [];
    const visibleFamilies = new Map();
    function matchingFamily(events) {
        const first = events[0];
        const last = events.at(-1);
        if (barriers.some(offset => offset >= first.source.end && offset < last.source.start))
            return undefined;
        const tokens = events.map(event => exactToken(event, chart.pitchFrame));
        return tokens.every((token) => token !== undefined)
            ? visibleFamilies.get(canonicalSignature(tokens, chart)) : undefined;
    }
    function rangeEditor(slot) {
        const editor = node('details', '', 'range-editor');
        editor.append(node('summary', 'Group from this chord to that chord'));
        function endpoint(id, label, order) {
            const field = node('input');
            field.type = 'number';
            field.min = '1';
            field.max = String(chart.chords.length);
            field.value = String(order + 1);
            const description = node('span');
            description.id = id;
            field.setAttribute('aria-describedby', id);
            const wrapper = node('label', label);
            wrapper.append(field);
            editor.append(wrapper, description);
            return { field, description };
        }
        const first = endpoint('first-chord-location', 'First chord number', slot.events[0].order);
        const last = endpoint('last-chord-location', 'Last chord number (inclusive)', slot.events.at(-1).order);
        const preview = node('p', '', 'range-preview');
        preview.setAttribute('role', 'status');
        function gate(label) {
            const field = node('input');
            field.type = 'checkbox';
            const wrapper = node('label', label);
            wrapper.prepend(field);
            editor.append(wrapper);
            return { field, wrapper };
        }
        editor.append(preview);
        const crossing = gate('Allow this range to cross section headings');
        const replace = gate('Replace overlapping owner-confirmed groups');
        function selection() {
            const start = first.field.valueAsNumber - 1;
            const end = last.field.valueAsNumber - 1;
            return { start, length: end - start + 1 };
        }
        const save = button('Confirm chord range', () => {
            const match = selection();
            try {
                corrections = confirmRange(chart, roadmap, corrections, match, {
                    crossing: crossing.field.checked, replaceOwner: replace.field.checked,
                });
                selected = chart.chords[match.start].id;
                eventPage = 0;
                correctionError = '';
                refresh();
                detail.querySelector('h3')?.focus();
            }
            catch (error) {
                preview.textContent = error instanceof Error ? error.message : 'Could not confirm this range.';
            }
        });
        editor.append(save);
        function update() {
            const match = selection();
            const start = chart.chords[match.start];
            const end = chart.chords[last.field.valueAsNumber - 1];
            for (const [endpoint, event] of [[first, start], [last, end]]) {
                endpoint.description.textContent = event ? `${event.symbol} · line ${lineOf(event)} · chord ${event.order + 1} of ${chart.chords.length}` : '';
            }
            const valid = !!start && !!end && match.length > 0;
            crossing.wrapper.hidden = !valid || start.sectionId === end.sectionId;
            replace.wrapper.hidden = !valid || !conflictingOwnerSlots(roadmap, match).length;
            crossing.field.checked = replace.field.checked = false;
            save.disabled = !valid;
            const family = valid && (slot.kind === 'ungrouped' || slot.kind === 'variation') && matchingFamily(chart.chords.slice(match.start, match.start + match.length));
            save.textContent = family ? 'Use matching group ' + familyLabel(family.id) : 'Confirm chord range';
            preview.textContent = valid ? sequence(chart.chords.slice(match.start, match.start + match.length)) :
                'Choose chord numbers in chart order.';
        }
        first.field.addEventListener('input', update);
        last.field.addEventListener('input', update);
        update();
        return editor;
    }
    function nameEditor(slot) {
        const wrapper = node('div');
        const field = node('input');
        field.type = 'text';
        field.value = nameOf(slot) ?? '';
        const label = node('label', 'Phrase name (optional)');
        label.append(field);
        const save = () => {
            const name = field.value.trim();
            const first = slot.events[0].id;
            const shared = slot.familyId && !occurrenceNames.has(first) && (familyNames.has(slot.familyId) ||
                roadmap.slots.some(other => other !== slot && other.familyId === slot.familyId));
            if (slot.familyId && shared) {
                if (name)
                    familyNames.set(slot.familyId, name);
                else
                    familyNames.delete(slot.familyId);
            }
            else if (name)
                occurrenceNames.set(slot.events[0].id, { last: slot.events.at(-1).id, name });
            else
                occurrenceNames.delete(slot.events[0].id);
            render();
            detail.querySelector('h3')?.focus();
        };
        field.addEventListener('keydown', event => { if (event.key === 'Enter') {
            event.preventDefault();
            save();
        } });
        wrapper.append(label, button('Save phrase name', save));
        return wrapper;
    }
    function renderCorrections(slot) {
        const controls = node('details', '', 'roadmap-corrections');
        controls.append(node('summary', 'Edit boundaries'));
        if (mode === 'learn') {
            controls.append(rangeEditor(slot));
        }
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
            actions.append(button('Join with next', () => changeBoundaries([{ ...group([...events, ...next.events]), teach: true }], confirm.checked)));
            if (events.length > 1)
                actions.append(button('Move boundary left', () => changeBoundaries([
                    group(events.slice(0, -1)), group([events.at(-1), ...next.events]),
                ], confirm.checked)));
            if (next.events.length > 1)
                actions.append(button('Move boundary right', () => changeBoundaries([
                    group([...events, next.events[0]]), group(next.events.slice(1)),
                ], confirm.checked)));
        }
        if (slot.kind !== 'ungrouped' || slot.rowCandidate) {
            actions.append(button('Dismiss grouping', () => changeBoundaries([{ kind: 'dismiss', events }], confirm.checked)));
        }
        controls.append(confirmLabel, actions);
        const error = node('p', correctionError, 'roadmap-correction-error');
        error.setAttribute('role', 'status');
        controls.append(error);
        return controls;
    }
    function renderSection(id) {
        const evidence = roadmap.structure?.sections.get(id);
        const transposed = roadmap.structure?.transposed.get(id);
        const range = roadmap.structure?.ranges.get(id);
        if (!range)
            return;
        const events = chart.chords.slice(range.start, range.start + range.length);
        function labelFor(sectionId) {
            const index = chart.sections.findIndex(({ id }) => id === sectionId);
            return mode === 'learn' ? chart.sections[index]?.label ?? `Section ${index + 1}` : `Section ${index + 1}`;
        }
        const title = node('h3', `${evidence?.familyId ? `Section family ${sectionFamilies.get(evidence.familyId)} · ` : ''}${labelFor(id)}`);
        title.tabIndex = -1;
        detail.append(title);
        if (evidence?.kind === 'exact' && evidence.reference) {
            detail.append(node('p', `Exact ordered chord match with ${labelFor(evidence.reference)}.`));
        }
        if (transposed)
            detail.append(node('p', `Transposition-equivalent sequence with ${labelFor(transposed)}. Rhythm is separate.`));
        if (evidence?.kind === 'reference')
            detail.append(node('p', 'Reference section for this family.'));
        if (evidence?.kind === 'ambiguous') {
            detail.append(node('p', `Ambiguous alignment. Possible references: ${evidence.alternatives?.map(labelFor).join(', ')}.`));
        }
        if (evidence?.kind === 'variant' && evidence.reference) {
            detail.append(node('p', `Sequence variant of ${labelFor(evidence.reference)}.`));
            if (evidence.possibleTurnaround)
                detail.append(node('p', 'Possible turnaround at the end of this section.'));
            if (mode !== 'recall' || revealed) {
                const names = mode === 'learn' || revealed;
                const list = node('ul');
                for (const edit of evidence.edits ?? []) {
                    const annotate = (event) => `${names ? event.symbol : relationshipOf(event)} (line ${lineOf(event)})`;
                    const label = edit.kind === 'insert' ? `Insertion: ${annotate(edit.actual)}`
                        : edit.kind === 'omit' ? `Omission: ${annotate(edit.reference)} after ${edit.actualOffset} section events`
                            : `Substitution: ${annotate(edit.reference)} → ${annotate(edit.actual)}`;
                    const item = node('li', label);
                    const target = edit.actual ?? events[Math.min(edit.actualOffset, events.length - 1)];
                    if (mode === 'learn') {
                        item.append(' ', button(edit.actual ? 'Show changed chord' : 'Show omission boundary', () => onSource([target])));
                        if (edit.reference)
                            item.append(' ', button('Show reference chord', () => onSource([edit.reference])));
                    }
                    list.append(item);
                }
                detail.append(list);
            }
        }
        if (mode !== 'learn')
            appendReveal('section');
        if (mode === 'learn')
            detail.append(button('Show section chords', () => onSource(events)));
        if (revealed)
            appendChordDetails(events);
    }
    function appendCloseAlternatives(slot) {
        if (slot.kind === 'owner' || slot.events.length < 2)
            return;
        const start = slot.events[0].order;
        const end = start + slot.events.length;
        const choices = [];
        for (const { id, matches } of roadmap.families) {
            for (const match of matches) {
                const last = match.start + match.length;
                if (match.start >= end)
                    break;
                if (last <= start || (match.start === start && last === end && id === slot.familyId))
                    continue;
                const agreement = (Math.min(end, last) - Math.max(start, match.start)) /
                    (Math.max(end, last) - Math.min(start, match.start));
                if (agreement < 0.75)
                    continue;
                choices.push({ familyId: id, match, agreement });
            }
        }
        if (!choices.length)
            return;
        choices.sort((a, b) => b.agreement - a.agreement || a.match.start - b.match.start ||
            b.match.length - a.match.length || Number(a.familyId.slice(1)) - Number(b.familyId.slice(1)));
        const near = node('details', '', 'roadmap-close-alternatives');
        near.append(node('summary', 'Close boundary alternatives'));
        for (const { familyId, match } of choices.slice(0, 3)) {
            const first = chart.chords[match.start];
            const last = chart.chords[match.start + match.length - 1];
            near.append(button(`${familyLabel(familyId)} · Lines ${lineOf(first)}–${lineOf(last)} · ${match.length} events`, () => inspectAlternative(familyId, match)));
        }
        detail.append(near);
    }
    function renderDetail() {
        detail.replaceChildren();
        detail.hidden = !selected && !inspected && !inspectedSection;
        if (inspectedSection) {
            renderSection(inspectedSection);
            return;
        }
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
        if (mode === 'learn')
            detail.append(nameEditor(slot));
        if (slot.familyId) {
            const members = roadmap.slots.filter(other => other.familyId === slot.familyId);
            const confirmed = members.filter(other => other.provenance === 'owner').length;
            detail.append(node('p', `Family ${familyLabel(slot.familyId)} · ${members.length} ${members.length === 1 ? 'occurrence' : 'occurrences'} · ${confirmed} confirmed`));
        }
        if (mode !== 'recall' || revealed) {
            detail.append(node('p', describe(events, mode === 'learn' || revealed), 'roadmap-sequence'));
            for (const variation of slot.variations ?? []) {
                const expected = mode === 'learn' || revealed ? variation.original.symbol : relationshipOf(variation.original);
                detail.append(node('p', `${familyLabel(variation.familyId)}: event ${variation.differingIndex + 1} is ${expected}.`));
            }
        }
        if (mode !== 'learn')
            appendReveal('occurrence');
        if (mode === 'learn')
            detail.append(button('Show chart source', () => onSource(events)));
        if (mode === 'learn' || revealed) {
            const tiles = node('div', '', 'chord-strip');
            if (slot.familyId)
                tiles.dataset.tone = familyTone(slot.familyId);
            for (const event of events.slice(eventPage * EVENT_PAGE_SIZE, (eventPage + 1) * EVENT_PAGE_SIZE)) {
                const chord = mode === 'learn' ? button(displayName(event), () => onSource([event])) : node('span', displayName(event));
                if (mode === 'learn')
                    chord.setAttribute('aria-label', `${displayName(event)}, show source line ${lineOf(event)}`);
                const durations = chart.timing.filter(entry => entry.target.kind === 'chord' &&
                    entry.target.id === event.id && entry.duration !== undefined);
                for (const entry of durations) {
                    const duration = `${entry.duration} ${entry.unit} (${entry.provenance})`;
                    chord.append(node('small', duration));
                    if (mode === 'learn')
                        chord.setAttribute('aria-label', `${chord.getAttribute('aria-label')}, ${duration}`);
                }
                tiles.append(chord);
            }
            detail.insertBefore(tiles, title.nextSibling);
            appendChordDetails(events);
        }
        if (mode === 'learn' && (slot.kind === 'ungrouped' || slot.kind === 'variation')) {
            const family = matchingFamily(events);
            if (family && slot.sectionIds.length === 1 && !conflictingOwnerSlots(roadmap, { start: events[0].order, length: events.length }).length) {
                detail.append(button('Use matching group ' + familyLabel(family.id), () => {
                    corrections = confirmRange(chart, roadmap, corrections, { start: events[0].order, length: events.length });
                    refresh();
                    detail.querySelector('h3')?.focus();
                }));
            }
        }
        appendCloseAlternatives(slot);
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
        return `${familyLabel(family.id)} · ${family.recurrence} nonoverlapping · ${family.matches.length} matches`;
    }
    function inspectAlternative(familyId, match) {
        inspectedSection = undefined;
        eventPage = 0;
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
        const title = node('h3', `Automatic candidate ${familyLabel(familyId)}`);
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
    const printControls = node('div', '', 'print-controls');
    const titleField = node('input');
    titleField.type = 'text';
    const titleLabel = node('label', 'Print title (optional)');
    titleLabel.append(titleField);
    const printButton = button('Print / Save PDF', () => window.print());
    let importedTitle = '';
    const paper = node('article', '', 'play-along-paper');
    function preparePaper() {
        paper.remove();
        if (!chart || mode !== 'learn' || host.closest('[hidden]'))
            return;
        paper.replaceChildren(node('h1', importedTitle || titleField.value.trim() || 'Play-along reference'));
        const facts = [...printFacts(), nameChoice.value === 'actual' ? 'Actual chords' : 'Chords as written'];
        if (facts.length)
            paper.append(node('p', facts.join(' · ')));
        paper.append(node('h2', 'Harmonic roadmap'));
        const flow = node('div', '', 'paper-map');
        for (const section of timeline.querySelectorAll('.roadmap-section')) {
            const heading = section.querySelector('h3')?.textContent;
            const tiles = section.querySelectorAll('button');
            tiles.forEach((tile, index) => {
                const start = node('span', '', 'paper-start');
                if (!index && heading)
                    start.append(node('strong', heading));
                const tag = node('span', tile.textContent ?? '', 'paper-tile');
                if (tile.dataset.tone)
                    tag.dataset.tone = tile.dataset.tone;
                start.append(tag);
                flow.append(start, ' ');
                const slot = tileSlots.get(tile);
                if (slot && (!slot.familyId || slot.kind === 'variation' || slot.interpretation)) {
                    flow.append(document.createTextNode(displaySequence(slot.events) + ' '));
                }
            });
        }
        paper.append(flow);
        const legend = node('section', '', 'paper-vocabulary');
        renderVocabulary(legend, true);
        paper.append(legend);
        document.body.append(paper);
    }
    window.addEventListener('beforeprint', preparePaper);
    window.addEventListener('afterprint', () => { paper.remove(); paper.replaceChildren(); });
    function render() {
        paper.remove();
        printControls.remove();
        if (mode === 'learn') {
            nameChoice.options[1].disabled = chart.pitchFrame !== 'sounding';
            if (nameChoice.options[1].disabled)
                nameChoice.value = 'written';
            nameChoice.options[1].text = nameChoice.options[1].disabled ? 'Actual chords (pitch unresolved)' : 'Actual chords';
            printControls.replaceChildren(nameLabel, ...(importedTitle ? [] : [titleLabel]), printButton);
            header.append(printControls);
        }
        const frame = chart.pitchFrame === 'unresolved' ? 'Written matches within this chart' : `Exact matches · ${chart.pitchFrame} frame`;
        const contextNote = chart.pitchFrame === 'unresolved' ? 'Comparing chords as written. ' :
            !hasKey() ? 'No key selected or suggested. ' : '';
        context.textContent = contextNote + 'Phrase map shows event order; spacing is schematic.';
        overview.textContent = `${frame} · Rhythm ${roadmap.rhythm} · ${roadmap.eventCount} chord events · ${roadmap.slots.length} roadmap slots · ${roadmap.repeatEvents} events in exact repeats` +
            (roadmap.confirmedEvents ? ` · ${roadmap.confirmedEvents} events in confirmed groups` : '');
        warning.textContent = [...roadmap.limits,
            ...(roadmap.families.some(({ literalEvidence }) => (literalEvidence?.length ?? 0) > 1)
                ? ['Equivalent written modifiers match within this chart. Original symbols remain in each occurrence.'] : []),
            ...(roadmap.staleCorrections.length ? [`${roadmap.staleCorrections.length} stale corrections from an earlier source revision or invalid reference are inactive.`] : []),
        ].join(' ');
        renderVocabulary();
        renderTimeline();
        renderDetail();
        renderAlternatives();
    }
    function refresh() {
        roadmap = buildRoadmap(chart, { registry, corrections, selection: 'evidence' });
        registry = roadmap.registry;
        barriers = chordGapOffsets(chart);
        visibleFamilies.clear();
        const primaryIds = new Set(roadmap.slots.map(slot => slot.familyId));
        for (const family of roadmap.families) {
            if (primaryIds.has(family.id))
                visibleFamilies.set(family.signature, family);
        }
        // In this revision a contiguous span is uniquely identified by its endpoints.
        const owners = new Map(roadmap.slots
            .map(slot => [slot.events[0].id, slot.events.at(-1).id]));
        for (const [first, { last }] of occurrenceNames) {
            if (owners.get(first) !== last)
                occurrenceNames.delete(first);
        }
        sectionFamilies.clear();
        for (const section of chart.sections) {
            const id = roadmap.structure?.sections.get(section.id)?.familyId;
            if (id && !sectionFamilies.has(id))
                sectionFamilies.set(id, sectionFamilies.size + 1);
        }
        familyOrder.clear();
        for (const slot of roadmap.slots) {
            if (slot.familyId)
                familyLabel(slot.familyId);
            for (const variation of slot.variations ?? [])
                familyLabel(variation.familyId);
        }
        for (const family of roadmap.families)
            familyLabel(family.id);
        selected = selectedSlot() ? selected : undefined;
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
            if (chart?.revision.id !== next.revision.id || chart.format !== next.format) {
                titleField.value = '';
                const titles = new Set(next.directives.filter(d => d.kind === 'metadata' && (d.name === 'title' || d.name === 't'))
                    .map(d => d.value?.trim()).filter(Boolean));
                importedTitle = titles.size === 1 ? [...titles][0] : '';
                familyNames.clear();
                occurrenceNames.clear();
                timeline.scrollLeft = 0;
                selected = undefined;
                reference.open = false;
                alternatives.open = false;
                expanded.clear();
                inspectedSection = undefined;
            }
            if (chart && chart.pitchFrame !== next.pitchFrame) {
                familyNames.clear();
                occurrenceNames.clear();
            }
            chart = next;
            inspected = undefined;
            alternatePage = 0;
            eventPage = 0;
            revealed = false;
            correctionError = '';
            host.hidden = false;
            refresh();
        },
    };
}
