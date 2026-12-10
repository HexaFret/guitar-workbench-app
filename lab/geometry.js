export const POSITION_MARKERS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
export const MIN_FRET_SPACE = 50;
export const NUT_X = 99;
export const NOTE_TARGET_SIZE = 44;
export const MAX_CAPO = 12;
export const BOARD_RIGHT_PAD = NOTE_TARGET_SIZE / 2 + 2;
export function physicalFretDistance(fret, scaleLength) {
    return scaleLength * (1 - 2 ** (-fret / 12));
}
export function fretGeometry(lastFret, spacing, availableWidth) {
    const distance = spacing === 'uniform' ? (fret) => fret
        : (fret) => physicalFretDistance(fret, 1);
    const extent = distance(lastFret);
    const smallestSpace = extent - distance(lastFret - 1);
    // A capo-open marker is on the wire, only half a fret space from the next marker.
    // Reserve clearance for every selectable capo so changing the capo never moves a wire.
    const lastSpaceAfterCapo = Math.min(lastFret, MAX_CAPO + 1);
    const smallestSpaceAfterCapo = distance(lastSpaceAfterCapo) - distance(lastSpaceAfterCapo - 1);
    const span = Math.ceil(Math.max(availableWidth - NUT_X - BOARD_RIGHT_PAD, MIN_FRET_SPACE * extent / smallestSpace, lastFret > 1 ? (2 * NOTE_TARGET_SIZE + 2) * extent / smallestSpaceAfterCapo : 0));
    const wire = (fret) => NUT_X + span * distance(fret) / extent;
    const center = (fret) => fret === 0 ? NUT_X - MIN_FRET_SPACE / 2
        : (wire(fret - 1) + wire(fret)) / 2;
    const noteCenter = (physicalFret, capo) => capo > 0 && physicalFret === capo ? wire(capo) : center(physicalFret);
    return { width: NUT_X + span + BOARD_RIGHT_PAD, wire, center, noteCenter };
}
