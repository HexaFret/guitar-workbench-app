import { importChart } from '../chart/import.js';
import { sourceText } from '../chart/model.js';
import { exploreSongChord, endSongExploration } from '../lab/app.js';
import { interpretChart, rankKeys, relationship } from './harmony.js';
import { chordExplanation, createHarmonyView, textElement } from './harmony-view.js';
import { createRoadmapView } from '../roadmap/view.js';
import { editDraft, editorText, pasteIntoDraft } from './draft.js';
function element(id) {
    return document.getElementById(id);
}
const input = element('chart-input');
const source = element('chart-source');
const status = element('chart-status');
const copyStatus = element('chart-copy-status');
const format = element('chart-format');
const songView = element('song-view');
const fretboardView = element('fretboard-view');
const songLink = element('nav-song');
const fretboardLink = element('nav-fretboard');
let draft = '';
let chart;
let interpretation;
let rankings;
let exploring = false;
let returnPosition;
const activeKey = () => harmony.selectedKey() ?? rankings.inferred;
const lineOf = (event) => lineNumber(chart, event.source.start);
const onSource = (events) => {
    if (chart)
        openSource(chart, events.map(({ source: span }) => span));
};
function updateHarmony(frameChanged) {
    if (!chart)
        return;
    if (frameChanged) {
        interpretation = interpretChart(chart, harmony.settings());
        rankings = rankKeys(interpretation);
        roadmap.load(interpretation.projection);
    }
    else {
        roadmap.refreshPresentation();
    }
    harmony.render(interpretation, rankings);
    const sectionCount = chart.sections.filter(({ label, chords }) => label !== null || chords.length > 0).length;
    const frameLabel = interpretation.projection.pitchFrame === 'unresolved' ? 'Comparing chords as written' : 'Comparing sounding chords';
    element('chart-summary').textContent = `${sectionCount} sections · ${chart.chords.length} chord occurrences · ${frameLabel}`;
}
const harmony = createHarmonyView(element('song-harmony'), element('advanced-harmony'), updateHarmony, lineOf, (spans) => {
    if (chart)
        openSource(chart, spans);
});
const chartWorkspace = ['chart-form', 'chart-result'].map((id) => ({
    panel: element(id), placeholder: document.createComment(id),
}));
let sourceScroll = { top: 0, left: 0 };
const roadmap = createRoadmapView(element('harmonic-roadmap'), {
    onMode(mode) {
        const conceal = mode !== 'learn';
        harmony.conceal(conceal);
        if (conceal && source.isConnected)
            sourceScroll = { top: source.scrollTop, left: source.scrollLeft };
        for (const { panel, placeholder } of chartWorkspace) {
            if (conceal && panel.isConnected)
                panel.replaceWith(placeholder);
            else if (!conceal)
                placeholder.replaceWith(panel);
        }
        if (!conceal)
            source.scrollTo(sourceScroll);
    },
    onSource,
    printFacts: () => harmony.printFacts(interpretation),
    lineOf,
    hasKey: () => Boolean(activeKey()),
    vocabularyNumbers(event) {
        const chord = interpretation.byId.get(event.id)?.chord;
        const key = activeKey();
        if (!chord || !key)
            return [];
        return harmony.vocabularyStyles().map(style => ({ style, text: relationship(chord, key, style) }));
    },
    relationshipOf(event) {
        return relationship(interpretation.byId.get(event.id)?.chord, activeKey(), harmony.style());
    },
    renderChord(event) {
        const entry = interpretation.byId.get(event.id);
        return chordExplanation(entry, activeKey(), harmony.style(), rankings, lineOf(event), (trigger) => {
            if (!entry.chord)
                return;
            returnPosition = { x: window.scrollX, y: window.scrollY, focus: trigger };
            exploring = true;
            exploreSongChord({
                id: event.id, written: event.symbol, chord: entry.chord, key: activeKey(), capo: interpretation.capo,
                returnToSong: () => { location.hash = 'song-lab'; },
            });
            location.hash = 'fretboard-lab';
        });
    },
});
function showView(moveFocus) {
    const song = location.hash === '#song-lab';
    songView.hidden = !song;
    fretboardView.hidden = song;
    songLink.toggleAttribute('aria-current', song);
    fretboardLink.toggleAttribute('aria-current', !song);
    (song ? songLink : fretboardLink).setAttribute('aria-current', 'page');
    if (moveFocus && (song || location.hash === '#fretboard-lab')) {
        if (song && exploring) {
            endSongExploration();
            exploring = false;
            const position = returnPosition;
            returnPosition = undefined;
            position?.focus?.focus({ preventScroll: true });
            if (position)
                window.scrollTo(position.x, position.y);
        }
        else {
            element(song ? 'song-heading' : 'fretboard-heading').focus();
        }
    }
}
window.addEventListener('hashchange', () => showView(true));
showView(false);
input.addEventListener('input', () => { draft = editDraft(draft, input.value); });
input.addEventListener('paste', (event) => {
    const clipboard = event.clipboardData;
    if (!clipboard?.types.includes('text/plain'))
        return;
    event.preventDefault();
    const pasted = clipboard.getData('text/plain');
    const start = input.selectionStart;
    draft = pasteIntoDraft(draft, start, input.selectionEnd, pasted);
    input.value = editorText(draft);
    const caret = start + editorText(pasted).length;
    input.setSelectionRange(caret, caret);
});
function renderSource(result, selected = []) {
    let target;
    const fragment = document.createDocumentFragment();
    let next = 0;
    for (const line of result.revision.lines) {
        const { start, end } = line.content;
        const content = sourceText(result.revision, line.content);
        const row = textElement('span', '');
        row.dataset.line = String(line.number);
        let cursor = 0;
        while (selected[next] && selected[next].start >= start && selected[next].start <= end) {
            const span = selected[next++];
            const left = span.start - start;
            const right = Math.min(end, span.end) - start;
            row.append(content.slice(cursor, left), textElement('mark', content.slice(left, right)));
            cursor = right;
            if (!target) {
                row.className = 'source-selected';
                row.tabIndex = -1;
                target = row;
            }
        }
        row.append(content.slice(cursor));
        fragment.append(row, sourceText(result.revision, line.ending));
    }
    source.replaceChildren(fragment);
    return target;
}
function openSource(result, spans) {
    element('chart-original').open = true;
    const target = renderSource(result, spans);
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    target?.focus({ preventScroll: true });
}
function lineNumber(result, offset) {
    const lines = result.revision.lines;
    let low = 0;
    let high = lines.length;
    while (low + 1 < high) {
        const middle = (low + high) >>> 1;
        if (lines[middle].content.start <= offset)
            low = middle;
        else
            high = middle;
    }
    return lines[low].number;
}
function replaceContents(target, children) {
    const fragment = document.createDocumentFragment();
    for (const child of children)
        fragment.append(child);
    target.replaceChildren(fragment);
}
function sourceButton(label, location, result, onReveal) {
    const line = lineNumber(result, location.start);
    const button = textElement('button', label);
    button.type = 'button';
    button.className = 'chart-location';
    button.setAttribute('aria-label', `${label}, line ${line}`);
    button.addEventListener('click', () => {
        openSource(result, [location]);
        element('chart-anchor').textContent = '';
        onReveal?.();
    });
    return button;
}
function renderChart(result) {
    renderSource(result);
    const name = result.format === 'chordpro' ? 'BandHelper ChordPro' : 'Ultimate Guitar plain text';
    const formatLabel = result.formatChoice === 'auto' ? 'Detected' : 'Selected';
    status.textContent = `${formatLabel} format: ${name}`;
    const sections = result.sections.filter(({ label, chords }) => label !== null || chords.length > 0);
    const chordById = new Map(result.chords.map((chord) => [chord.id, chord]));
    const anchorStatus = element('chart-anchor');
    anchorStatus.textContent = '';
    replaceContents(element('chart-sections'), sections.map((section) => {
        const group = document.createElement('section');
        group.className = 'import-section';
        const heading = textElement('h3', section.label ?? 'Unlabeled');
        if (section.heading)
            heading.replaceChildren(sourceButton(section.label ?? 'Unlabeled', section.heading, result));
        const list = document.createElement('ul');
        list.className = 'chart-chords';
        for (const id of section.chords) {
            const chord = chordById.get(id);
            const item = document.createElement('li');
            const label = chord.interpretation.status === 'recognized' ? chord.symbol
                : `${chord.symbol} · ${chord.interpretation.status === 'notation-only' ? 'unsupported formula' : chord.interpretation.status}`;
            item.append(sourceButton(label, chord.source, result, () => {
                const anchor = chord.lyricAnchor;
                if (anchor.kind === 'lyric') {
                    const lyric = result.revision.lines.find(({ id }) => id === anchor.lineId);
                    anchorStatus.textContent = `${chord.symbol} · Lyric line ${lyric?.number}, insertion offset ${anchor.offset}`;
                }
                else {
                    anchorStatus.textContent = `${chord.symbol} · ${anchor.kind === 'instrumental' ? 'Instrumental row' : 'Lyric alignment unresolved'}`;
                }
            }));
            list.append(item);
        }
        group.append(heading, list);
        return group;
    }));
    const renderList = (id, records, empty) => {
        replaceContents(element(id), records.length === 0 ? [textElement('li', empty)] : records.map((record) => {
            const item = document.createElement('li');
            const row = sourceButton(record.label, record.source, result);
            item.append(textElement('span', `Line ${lineNumber(result, record.source.start)}`), row);
            return item;
        }));
    };
    renderList('chart-directives', result.directives.filter(({ kind }) => kind !== 'section')
        .map(({ raw, source }) => ({ label: raw, source })), 'No metadata or directives.');
    renderList('chart-diagnostics', result.diagnostics.map(({ message, source }) => ({ label: message, source })), 'No import diagnostics.');
    copyStatus.textContent = '';
    element('chart-original').open = false;
    element('chart-result').hidden = false;
}
element('chart-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (draft.trim().length === 0) {
        status.textContent = 'Paste a chart to import.';
        input.focus();
        return;
    }
    chart = importChart(draft, { format: format.value, previous: chart });
    renderChart(chart);
    updateHarmony(true);
});
element('chart-copy').addEventListener('click', async () => {
    if (!chart)
        return;
    try {
        await navigator.clipboard.writeText(chart.revision.text);
        copyStatus.textContent = 'Original chart copied.';
    }
    catch {
        copyStatus.textContent = 'Clipboard access is unavailable. The original chart is still visible above.';
    }
});
