import { formatNote } from '../theory/pitch.js';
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
export function createHarmonyView(host, change, lineOf, onSource) {
    function control(label, options, frameChanged = false) {
        const select = textElement('select', '');
        for (const [text, value] of options)
            select.add(new Option(text, value));
        select.addEventListener('change', () => change(frameChanged));
        const field = textElement('label', label);
        field.append(select);
        fields.append(field);
        return select;
    }
    const heading = textElement('h2', 'Harmony');
    heading.id = 'song-harmony-heading';
    const setup = textElement('details', '');
    const fields = textElement('div', '');
    fields.className = 'fields harmony-fields';
    setup.append(textElement('summary', 'Pitch frame and key settings'), fields);
    const notation = control('Written notation', [['Unresolved', 'unresolved'], ['Written shapes', 'shape'], ['Sounding notation', 'sounding']], true);
    const capo = control('Song capo', [
        ['Use chart metadata', ''], ...Array.from({ length: 13 }, (_, fret) => [fret ? String(fret) : 'No capo', String(fret)]),
    ], true);
    const keyFrame = control('Imported key pitch frame', [['Unresolved', 'unresolved'], ['Shape key', 'shape'], ['Sounding key', 'sounding']]);
    const key = control('Manual sounding key', [
        ['Use candidate ranking', ''],
        ...['major', 'naturalMinor'].flatMap((mode) => tonicSpellings.flat().map((tonic) => [keyLabel({ tonic, mode }), `${tonic}:${mode}`])),
    ]);
    const numerals = control('Numeral presentation', [['Roman numerals', 'roman'], ['Nashville numbers', 'nashville']]);
    const status = textElement('p', '');
    status.setAttribute('role', 'status');
    const evidence = textElement('details', '');
    const placeholder = document.createComment('key evidence');
    const evidenceBody = textElement('div', '');
    evidence.append(textElement('summary', 'Candidate keys and evidence'), evidenceBody);
    host.append(heading, setup, status, evidence);
    function selectedKey() {
        if (!key.value)
            return undefined;
        const [tonic, mode] = key.value.split(':');
        return { tonic, mode };
    }
    function render(interpretation, rankings) {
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
        evidenceBody.replaceChildren(textElement('p', `${interpretation.capoStatus}${interpretation.capo === undefined ? '' : ` · Fret ${interpretation.capo}`}`), textElement('p', [keyStatus, shape, sounding].filter(Boolean).join(' · ')), metadata, textElement('p', `Coverage: ${rankings.supportedCount} of ${interpretation.events.length} events · ${rankings.distinctCount} distinct supported chords. Scores compare observed evidence.`), excluded, candidateList);
        host.hidden = false;
    }
    return {
        settings() {
            return { notation: notation.value, ...(capo.value ? { capo: Number(capo.value) } : {}) };
        },
        style: () => numerals.value,
        selectedKey,
        render,
        conceal(concealed) {
            if (concealed) {
                evidence.replaceWith(placeholder);
                setup.hidden = true;
                status.hidden = true;
            }
            else {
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
