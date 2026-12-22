import { formatNote } from '../theory/pitch.js';
import { capoNote, musicalNote } from '../theory/chords.js';
import { tonicSpellings } from '../lab/model.js';
import { interpretKeyMetadata, keyLabel, relationship, scaleFit } from './harmony.js';
export function textElement(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}
const evidenceLabels = {
    root: 'In-scale root', triad: 'Matching triad', seventh: 'Scale-contained seventh',
    dominant: 'Dominant to tonic', ending: 'Section ends on tonic',
};
export function createHarmonyView(host, setup, change, lineOf, onSource) {
    function control(label, options, frameChanged = false, parent = fields) {
        const select = textElement('select', '');
        for (const [text, value] of options)
            select.add(new Option(text, value));
        select.addEventListener('change', () => change(frameChanged));
        const field = textElement('label', label);
        field.append(select);
        parent.append(field);
        return select;
    }
    const heading = textElement('h2', 'Chart key and capo');
    const chartSummary = textElement('div', '');
    chartSummary.className = 'chart-key-summary';
    const chartControls = textElement('div', '');
    chartControls.className = 'chart-capo-controls';
    const reference = textElement('input', '');
    reference.type = 'text';
    reference.autocomplete = 'off';
    const referenceLabel = textElement('label', 'Key on chart or online');
    const referenceSource = textElement('small', '');
    referenceSource.id = 'key-reference-source';
    reference.setAttribute('aria-describedby', referenceSource.id);
    reference.placeholder = 'Optional reference key';
    const referenceField = textElement('div', '');
    referenceLabel.append(reference);
    const example = textElement('details', '');
    const exampleText = textElement('p', '');
    example.append(textElement('summary', 'Capo example'), exampleText);
    referenceField.append(referenceLabel, referenceSource);
    chartControls.append(referenceField);
    let referenceChart;
    const summaryAnchor = document.createComment('printed chart information');
    heading.id = 'song-harmony-heading';
    const fields = textElement('div', '');
    fields.className = 'fields harmony-fields';
    setup.append(fields);
    const notation = control('Chord notation identified by the source (optional)', [['Unknown', 'unresolved'], ['Source lists chord shapes', 'shape'], ['Source lists concert-pitch chords', 'sounding']], true);
    const capo = control('Capo position on chart', [
        ['Use the capo shown on the chart', ''], ...Array.from({ length: 13 }, (_, fret) => [fret ? String(fret) : 'No capo', String(fret)]),
    ], true, chartControls);
    chartControls.append(example, chartSummary);
    const keyFrame = control('Printed key type identified by the chart (optional)', [['Unknown', 'unresolved'], ['Chart labels a shape key', 'shape'], ['Chart labels a concert-pitch key', 'sounding']]);
    const key = control('Verified concert-pitch key from a chart or reference (optional)', [
        ['Automatic (app suggestion)', ''],
        ...['major', 'naturalMinor'].flatMap((mode) => tonicSpellings.flat().map((tonic) => [keyLabel({ tonic, mode }), `${tonic}:${mode}`])),
    ]);
    const numerals = control('How should chord numbers be shown?', [['Roman numerals', 'roman'], ['Nashville numbers', 'nashville'], ['Both', 'both'], ['Off', 'off']]);
    const status = textElement('p', '');
    status.setAttribute('role', 'status');
    const evidence = textElement('details', '');
    const placeholder = document.createComment('key evidence');
    const evidenceBody = textElement('div', '');
    evidence.append(textElement('summary', 'How did the app suggest a key?'), evidenceBody);
    setup.append(status, evidence);
    host.append(heading, chartControls);
    function selectedKey() {
        if (!key.value)
            return undefined;
        const [tonic, mode] = key.value.split(':');
        return { tonic, mode };
    }
    function render(interpretation, rankings) {
        const chart = interpretation.projection;
        if (referenceChart?.revision.id !== chart.revision.id || referenceChart.format !== chart.format) {
            reference.value = '';
            example.open = false;
        }
        referenceChart = chart;
        const fret = interpretation.capo;
        example.hidden = fret === undefined;
        if (fret !== undefined) {
            const chord = formatNote(capoNote(musicalNote('D'), fret));
            exampleText.textContent = fret === 0 ? 'With no capo, a D shape produces a D chord.'
                : `At capo fret ${fret}, a D shape produces ${/^[AEF]/.test(chord) ? 'an' : 'a'} ${chord} chord.`;
        }
        const manual = selectedKey();
        const active = manual ?? rankings.inferred;
        const frame = interpretation.projection.pitchFrame === 'unresolved' ? 'Pitch frame unresolved' : 'Sounding pitch frame';
        status.textContent = `${frame} · ${active ? `${manual ? 'Owner-selected' : 'Inferred'} key ${keyLabel(active)}` : 'Active key unresolved'}`;
        const claims = [...interpretation.keyClaims, ...interpretation.capoClaims];
        const metadata = textElement('ul', '');
        for (const claim of claims) {
            const row = textElement('li', '');
            const link = textElement('button', claim.raw);
            link.type = 'button';
            link.addEventListener('click', () => onSource([claim.source]));
            row.append(link);
            metadata.append(row);
        }
        const excluded = textElement('details', '');
        excluded.append(textElement('summary', `Excluded events (${rankings.excluded.length})`));
        const excludedList = textElement('ul', '');
        for (const { event, reason } of rankings.excluded) {
            excludedList.append(textElement('li', `Line ${lineOf(event)} · ${event.symbol} · ${reason}`));
        }
        excluded.append(excludedList);
        const candidateList = textElement('ol', '');
        const leadingScore = rankings.candidates[0].score;
        if (rankings.supportedCount) {
            for (const candidate of rankings.candidates) {
                const entry = textElement('li', '');
                const candidateDetails = textElement('details', '');
                const margin = leadingScore - candidate.score;
                const cue = margin === 0 ? (rankings.candidates[1].score === leadingScore ? ' · Tied lead' : ' · Leader')
                    : margin === 1 ? ' · One point behind' : '';
                candidateDetails.append(textElement('summary', `${keyLabel(candidate.key)} · ${candidate.score} points${cue}`));
                candidateDetails.addEventListener('toggle', () => {
                    if (!candidateDetails.open || candidateDetails.childElementCount > 1)
                        return;
                    const list = textElement('ul', '');
                    function evidenceRow(label, ids) {
                        const events = ids.map((id) => interpretation.byId.get(id).event);
                        const control = textElement('button', `${label} · ${events.map((event) => `line ${lineOf(event)} ${event.symbol}`).join(' → ')}`);
                        control.type = 'button';
                        control.addEventListener('click', () => onSource(events.map(({ source }) => source)));
                        const row = textElement('li', '');
                        row.append(control);
                        list.append(row);
                    }
                    for (const { kind, points, events } of candidate.evidence)
                        evidenceRow(`${evidenceLabels[kind]} (+${points})`, events);
                    for (const { id, notes } of candidate.counterevidence)
                        evidenceRow(`Outside scale: ${notes.join(', ')}`, [id]);
                    candidateDetails.append(list);
                });
                entry.append(candidateDetails);
                candidateList.append(entry);
            }
        }
        const imported = interpretKeyMetadata(interpretation.keyClaims, keyFrame.value, interpretation.capo);
        const printed = (claims) => [...new Set(claims.map(claim => claim.value?.trim() || claim.raw))].join(' / ') || 'Not in pasted text';
        const printedCapo = printed(interpretation.capoClaims);
        referenceSource.textContent = interpretation.keyClaims.length
            ? `Printed key: ${printed(interpretation.keyClaims)}` : '';
        capo.options[0].text = interpretation.capoClaims.length
            ? `From chart: ${printedCapo === '0' ? 'No capo' : printedCapo}` : 'Not in pasted text';
        const instructions = [];
        if (interpretation.capoClaims.some(({ claim }) => claim?.kind !== 'capo' || claim.value > 12) ||
            new Set(interpretation.capoClaims.map(({ claim }) => claim?.value)).size > 1)
            instructions.push('The chart gives conflicting or unclear capo instructions.');
        if (imported.status === 'transposed' && imported.shapeKey && imported.soundingKey) {
            instructions.push(`Capo ${interpretation.capo}: ${keyLabel(imported.shapeKey)} shapes sound as ${keyLabel(imported.soundingKey)}.`);
        }
        else if (imported.status === 'sounding' && imported.soundingKey) {
            instructions.push(`The printed key is confirmed as the sounding key: ${keyLabel(imported.soundingKey)}.`);
        }
        else if (imported.status === 'conflicting')
            instructions.push('The chart lists different keys.');
        else if (imported.status === 'unsupported')
            instructions.push('The printed key could not be interpreted.');
        else if (imported.status === 'unresolved-capo')
            instructions.push('The capo fret is needed to tell what key these shapes sound in.');
        if (active)
            instructions.push(`${manual ? 'Selected sounding key' : 'Suggested key from chords'}: ${keyLabel(active)}.`);
        if (active && imported.soundingKey && (active.mode !== imported.soundingKey.mode ||
            musicalNote(active.tonic).pitchClass !== musicalNote(imported.soundingKey.tonic).pitchClass)) {
            instructions.push('This differs from the sounding key indicated by the chart.');
        }
        chartSummary.replaceChildren();
        if (instructions.length)
            chartSummary.append(textElement('p', instructions.join(' ')));
        const scores = textElement('details', '');
        scores.className = 'key-rankings';
        scores.append(textElement('summary', 'Show other possible keys'), candidateList);
        const keyStatus = {
            absent: 'No imported key claim',
            conflicting: 'Imported key claims conflict',
            unsupported: 'Imported key claim is unsupported',
            'unresolved-frame': 'Imported key pitch frame unresolved',
            'unresolved-capo': 'Imported shape key needs an established capo',
            sounding: 'Imported key confirmed as sounding',
            transposed: 'Imported shape key transposed by capo',
        }[imported.status];
        const shape = imported.shapeKey ? `Written shape key ${keyLabel(imported.shapeKey)}` : undefined;
        const sounding = imported.soundingKey ? `Chart-derived sounding key claim ${keyLabel(imported.soundingKey)}` : undefined;
        evidenceBody.replaceChildren(textElement('p', `${interpretation.capoStatus}${interpretation.capo === undefined ? '' : ` · Fret ${interpretation.capo}`}`), textElement('p', [keyStatus, shape, sounding].filter(Boolean).join(' · ')), metadata, textElement('p', `Coverage: ${rankings.supportedCount} of ${interpretation.events.length} events · ${rankings.distinctCount} distinct supported chords. Scores compare observed evidence.`), excluded, scores);
        host.hidden = false;
        setup.hidden = host.classList.contains('harmony-concealed');
    }
    return {
        printFacts(interpretation) {
            const keys = [...new Set(interpretation.keyClaims.map(claim => claim.value?.trim()).filter(Boolean))];
            const facts = [];
            if (keys.length)
                facts.push('Chart key: ' + keys.join(' / '));
            if (reference.value.trim())
                facts.push('Reference key: ' + reference.value.trim());
            if (interpretation.capo !== undefined) {
                const label = capo.value ? 'Selected capo' : 'Chart capo';
                facts.push(label + ': ' + (interpretation.capo || 'No capo'));
            }
            return facts;
        },
        settings() {
            return { notation: notation.value, ...(capo.value ? { capo: Number(capo.value) } : {}) };
        },
        style: () => numerals.value === 'nashville' ? 'nashville' : 'roman',
        vocabularyStyles() {
            switch (numerals.value) {
                case 'both': return ['roman', 'nashville'];
                case 'off': return [];
                case 'nashville': return ['nashville'];
                default: return ['roman'];
            }
        },
        selectedKey,
        render,
        conceal(concealed) {
            if (concealed) {
                chartControls.replaceWith(summaryAnchor);
                evidence.replaceWith(placeholder);
                setup.hidden = true;
                status.hidden = true;
            }
            else {
                summaryAnchor.replaceWith(chartControls);
                placeholder.replaceWith(evidence);
                setup.hidden = false;
                status.hidden = false;
            }
            host.classList.toggle('harmony-concealed', concealed);
        },
    };
}
export function chordExplanation(entry, active, style, rankings, line, explore) {
    const { event, chord, reason, provenance, verifiedNotes } = entry;
    const details = textElement('details', '');
    const title = chord && chord.symbol !== event.symbol ? `${event.symbol} → ${chord.symbol}` : event.symbol;
    details.append(textElement('summary', `Line ${line} · ${title}`));
    const fit = scaleFit(chord, active, verifiedNotes);
    const fitText = fit.status === 'diatonic' ? 'Diatonic: every chord tone and specified bass belongs to the active scale.'
        : fit.status === 'non-diatonic' ? `Non-diatonic: ${fit.outside.map(formatNote).join(', ')} fall outside the active scale.`
            : 'Scale fit undetermined.';
    const hypothesis = chord && active ? rankings.possibleSecondaryDominant(event.id, active) : undefined;
    const explanation = chord && active
        ? `${relationship(chord, active, style)} relative to ${keyLabel(active)}. The numeral marks the root’s scale step, accidentals shift that step, and “bass” gives the explicit bass as a separate scale step in the same numeral system.`
        : 'Relationship unresolved.';
    details.append(textElement('p', [reason ?? provenance, explanation, fitText].filter(Boolean).join(' ')));
    if (verifiedNotes) {
        const { root, bass } = verifiedNotes;
        details.append(textElement('p', `Verified sounding root ${formatNote(root)}${bass ? ` · Explicit sounding bass ${formatNote(bass)}` : ''}. Only these notes are known. The complete chord formula is unresolved.`));
    }
    if (hypothesis)
        details.append(textElement('p', `Possible secondary dominant (${hypothesis}): the following chord is a fifth below and belongs to the active key.`));
    if (chord) {
        details.append(textElement('p', chord.tones.map(({ note, interval }) => `${formatNote(note)} ${interval}`).join(' · ') +
            (chord.bass ? ` · ${formatNote(chord.bass)} explicit bass (${chord.bassRole})` : '')));
        const button = textElement('button', 'Explore in Fretboard Lab');
        button.type = 'button';
        button.addEventListener('click', () => explore(button));
        details.append(button);
    }
    return details;
}
