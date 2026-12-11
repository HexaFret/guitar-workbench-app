import { roleLabels } from './appearance.js';
import { BOARD_RIGHT_PAD, fretGeometry, NOTE_TARGET_SIZE, NUT_X, POSITION_MARKERS } from './geometry.js';
import { guitarStrings } from './model.js';
const top = 87;
const rowSpacing = 46;
const bottom = 342;
const height = 358;
const y = (string) => top + (string - 1) * rowSpacing;
function svgElement(parent, tag, attrs, content) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs))
        element.setAttribute(name, String(value));
    if (content !== undefined)
        element.textContent = content;
    parent.append(element);
    return element;
}
export function renderBoard(board, notes, lastFret, capo, spacing, availableWidth) {
    const { wire, center, noteCenter, width } = fretGeometry(lastFret, spacing, availableWidth);
    board.setAttribute('viewBox', `0 0 ${width} ${height}`);
    board.setAttribute('width', String(width));
    board.setAttribute('height', String(height));
    board.replaceChildren();
    const end = width - BOARD_RIGHT_PAD;
    svgElement(board, 'rect', { class: 'wood', x: NUT_X, y: 62, width: end - NUT_X, height: bottom - 62, rx: 3 });
    if (capo > 0) {
        svgElement(board, 'rect', { class: 'behind-capo', x: NUT_X, y: 62, width: wire(capo) - NUT_X, height: bottom - 62 });
    }
    for (const fret of POSITION_MARKERS) {
        if (fret > lastFret)
            break;
        const double = fret === 12 || fret === 24;
        for (const cy of double ? [y(2.5), y(4.5)] : [y(3.5)]) {
            svgElement(board, 'circle', { class: 'inlay', 'data-fret': fret, cx: center(fret), cy, r: 5 });
        }
    }
    for (const { number, name } of guitarStrings) {
        svgElement(board, 'text', { class: 'string-name', x: 15, y: y(number) }, name);
        svgElement(board, 'line', {
            class: 'string', x1: NUT_X, x2: end, y1: y(number), y2: y(number),
            'stroke-width': 0.9 + number * 0.22,
        });
    }
    svgElement(board, 'text', { class: 'axis-name', x: 10, y: 22 }, 'Physical');
    svgElement(board, 'text', { class: 'axis-name relative', x: 10, y: 44 }, 'Relative');
    for (let fret = 0; fret <= lastFret; fret += 1) {
        const x = wire(fret);
        svgElement(board, 'line', {
            class: fret === 0 ? 'nut' : fret === capo ? 'capo-wire' : 'fret-wire',
            'data-wire': fret, x1: x, x2: x, y1: 62, y2: bottom,
        });
        const cx = center(fret);
        svgElement(board, 'text', { class: 'fret-number physical', x: cx, y: 22 }, String(fret));
        if (fret >= capo) {
            svgElement(board, 'text', { class: 'fret-number relative', x: cx, y: 44 }, String(fret - capo));
        }
    }
    for (const note of notes) {
        const displayedLabel = note.label === note.name ? '' : `, label ${note.label}`;
        const coordinates = `string ${note.string}, physical fret ${note.physicalFret}, relative fret ${note.relativeFret}`;
        const role = note.explicitBass && note.kind === 'chord' ? 'chord or additional bass tone' : roleLabels[note.kind].toLowerCase();
        const label = `${note.name}, ${role}${note.explicitBass ? ', explicit bass' : ''}${displayedLabel}, ${coordinates}`;
        const marker = svgElement(board, 'g', {
            class: `marker ${note.kind}`, role: 'button', tabindex: 0, 'aria-label': `Play ${label}`,
            'data-midi': note.midi, 'data-string': note.string, 'data-physical': note.physicalFret,
            'data-relative': note.relativeFret, 'data-kind': note.kind,
            transform: `translate(${noteCenter(note.physicalFret, capo)} ${y(note.string)})`,
        });
        svgElement(marker, 'title', {}, label);
        svgElement(marker, 'rect', {
            class: 'hit', x: -NOTE_TARGET_SIZE / 2, y: -NOTE_TARGET_SIZE / 2,
            width: NOTE_TARGET_SIZE, height: NOTE_TARGET_SIZE, rx: 6,
        });
        if (note.kind === 'root') {
            svgElement(marker, 'path', { class: 'marker-shape', d: 'M 0 -18 L 19 0 L 0 18 L -19 0 Z' });
        }
        else {
            svgElement(marker, 'circle', { class: 'marker-shape', cx: 0, cy: 0, r: 16 });
        }
        if (note.explicitBass) {
            marker.dataset.explicitBass = 'true';
            svgElement(marker, 'circle', { class: 'bass-outline', r: 20, fill: 'none' });
        }
        const text = svgElement(marker, 'text', { class: 'note-label', x: 0, y: 0 }, note.label);
        if (note.label.length > 3) {
            text.setAttribute('textLength', '23');
            text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        }
    }
}
