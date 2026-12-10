import { formatNote } from '../theory/pitch.js';
import { appearanceKey, contrastWarnings, defaults, finishes, isHex, markerText, presets, readAppearance, roleLabels, roles } from './appearance.js';
import { createPlayback } from './audio.js';
import { renderBoard } from './board.js';
import { MAX_CAPO } from './geometry.js';
import { boardNotes, chordMidi, chordName, keyHarmony, romanNumeral, tonicSpellings } from './model.js';
function element(id) {
    return document.querySelector('#' + id);
}
const select = (id) => element(id);
const tonic = select('tonic');
const spelling = select('spelling');
const mode = select('mode');
const labels = select('labels');
const spacing = select('spacing');
const last = select('last');
const capo = select('capo');
const showScale = element('show-scale');
const chords = element('chords');
const scroll = element('scroll');
const board = element('board');
const stop = element('stop');
const audioStatus = element('audio-status');
const playback = createPlayback((playing) => {
    stop.disabled = !playing;
    audioStatus.textContent = playing ? 'Playing' : '';
});
let chordIndex = 0;
let key = keyHarmony('G', 'major');
for (const [pitchClass, options] of tonicSpellings.entries()) {
    tonic.add(new Option(options[0], String(pitchClass)));
}
tonic.value = '7';
for (let fret = 1; fret <= 24; fret += 1)
    last.add(new Option(String(fret), String(fret)));
last.value = '12';
function updateSpellings() {
    const options = tonicSpellings[Number(tonic.value)];
    spelling.replaceChildren(...options.map((name) => new Option(name)));
    spelling.disabled = options.length === 1;
}
function updateCapos() {
    const previous = Number(capo.value);
    const maximum = Math.min(MAX_CAPO, Number(last.value));
    capo.replaceChildren(...Array.from({ length: maximum + 1 }, (_, fret) => new Option(fret === 0 ? 'None' : String(fret), String(fret))));
    capo.value = String(Math.min(previous, maximum));
}
function draw() {
    const notes = boardNotes(key, key.chords[chordIndex], Number(last.value), Number(capo.value), showScale.checked, labels.value);
    renderBoard(board, notes, Number(last.value), Number(capo.value), spacing.value, scroll.clientWidth);
}
function selectChord(index) {
    chordIndex = index;
    const chord = key.chords[index];
    for (const [position, button] of Array.from(chords.children).entries()) {
        button.setAttribute('aria-pressed', String(index === position));
    }
    element('chord-name').textContent = chordName(chord) + ' · ' + romanNumeral(chord);
    element('chord-notes').replaceChildren(...chord.notes.map((note) => {
        const item = document.createElement('li');
        item.textContent = formatNote(note);
        return item;
    }));
    draw();
}
function updateKey() {
    key = keyHarmony(spelling.value, mode.value);
    const modeLabel = mode.value === 'major' ? 'major' : 'natural minor';
    element('sounding').textContent = `Sounding key: ${formatNote(key.tonic)} ${modeLabel}`;
    chords.replaceChildren(...key.chords.map((chord, index) => {
        const button = document.createElement('button');
        const numeral = document.createElement('span');
        numeral.textContent = romanNumeral(chord);
        const name = document.createElement('strong');
        name.textContent = chordName(chord);
        button.type = 'button';
        button.append(numeral, name);
        button.addEventListener('click', () => selectChord(index));
        return button;
    }));
    selectChord(chordIndex);
}
async function play(notes) {
    try {
        await playback.play(notes);
    }
    catch {
        audioStatus.textContent = 'Audio is unavailable in this browser.';
    }
}
function playMarker(event) {
    const target = event.target;
    if (!(target instanceof Element))
        return;
    const marker = target.closest('[data-midi]');
    if (marker)
        void play([Number(marker.dataset.midi)]);
}
tonic.addEventListener('change', () => { updateSpellings(); updateKey(); });
spelling.addEventListener('change', updateKey);
mode.addEventListener('change', updateKey);
last.addEventListener('change', () => { updateCapos(); draw(); });
for (const control of [capo, labels, spacing, showScale])
    control.addEventListener('change', draw);
element('play').addEventListener('click', () => void play(chordMidi(key.chords[chordIndex])));
stop.addEventListener('click', playback.stop);
board.addEventListener('click', playMarker);
board.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        playMarker(event);
    }
});
let appearance = defaults();
try {
    appearance = readAppearance(localStorage.getItem(appearanceKey));
}
catch {
    // The application remains usable when browser storage is unavailable.
}
const finish = select('finish');
const preset = select('preset');
const colors = element('colors');
const colorError = element('color-error');
const storageStatus = document.createElement('p');
storageStatus.className = 'status';
storageStatus.setAttribute('role', 'status');
element('restore').after(storageStatus);
const colorFields = roles.map((role) => {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = roleLabels[role];
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.setAttribute('aria-label', roleLabels[role] + ' color picker');
    const text = document.createElement('input');
    text.type = 'text';
    text.maxLength = 7;
    text.spellcheck = false;
    text.setAttribute('aria-label', roleLabels[role] + ' hex color');
    text.setAttribute('aria-describedby', 'color-error');
    group.append(legend, picker, text);
    colors.append(group);
    function setColor(value) {
        appearance.colors[role] = value.toUpperCase();
        applyAppearance(true);
    }
    picker.addEventListener('input', () => setColor(picker.value));
    text.addEventListener('change', () => {
        if (isHex(text.value.trim())) {
            setColor(text.value.trim());
        }
        else {
            text.setAttribute('aria-invalid', 'true');
            colorError.textContent = 'Enter a six-digit RGB color such as #FFD052.';
        }
    });
    return { role, picker, text };
});
function applyAppearance(save) {
    const root = document.documentElement.style;
    root.setProperty('--wood', finishes[appearance.finish]);
    finish.value = appearance.finish;
    preset.value = Object.entries(presets).find(([, palette]) => roles.every((role) => palette[role] === appearance.colors[role]))?.[0] ?? 'custom';
    for (const { role, picker, text } of colorFields) {
        const color = appearance.colors[role];
        root.setProperty(`--marker-${role}`, color);
        root.setProperty(`--text-${role}`, markerText(color));
        picker.value = color;
        text.value = color;
        text.removeAttribute('aria-invalid');
    }
    colorError.textContent = '';
    element('warnings').replaceChildren(...contrastWarnings(appearance).map((warning) => {
        const item = document.createElement('li');
        item.textContent = warning;
        return item;
    }));
    if (save) {
        try {
            localStorage.setItem(appearanceKey, JSON.stringify(appearance));
        }
        catch {
            storageStatus.textContent = 'Appearance changes apply for this page only.';
        }
    }
}
finish.addEventListener('change', () => {
    appearance.finish = finish.value;
    applyAppearance(true);
});
preset.addEventListener('change', () => {
    appearance.colors = { ...presets[preset.value] };
    applyAppearance(true);
});
element('restore').addEventListener('click', () => { appearance = defaults(); applyAppearance(true); });
element('appearance').addEventListener('toggle', (event) => {
    if (event.currentTarget.open)
        element('appearance').scrollIntoView({ block: 'nearest' });
});
document.querySelector('.jump')?.addEventListener('click', () => { element('appearance').open = true; });
updateSpellings();
updateCapos();
applyAppearance(false);
updateKey();
let previousWidth = scroll.clientWidth;
new ResizeObserver(() => {
    if (scroll.clientWidth === previousWidth)
        return;
    previousWidth = scroll.clientWidth;
    draw();
}).observe(scroll);
