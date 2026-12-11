export const CHART_SCHEMA_VERSION = 1;
export const CHART_PARSER_VERSION = 2;
export function sourceText(revision, span) {
    if (span.revisionId !== revision.id)
        throw new Error('Source span belongs to another revision');
    return revision.text.slice(span.start, span.end);
}
export function makeRevision(id, text) {
    const lines = [];
    const addLine = (start, end, next) => {
        lines.push({
            id: `${id}:line:${start}`, number: lines.length + 1,
            content: { revisionId: id, start, end },
            ending: { revisionId: id, start: end, end: next },
        });
    };
    let start = 0;
    for (const ending of text.matchAll(/\r\n|\n|\r/g)) {
        const end = ending.index;
        const next = end + ending[0].length;
        addLine(start, end, next);
        start = next;
    }
    addLine(start, text.length, text.length);
    return freezeChartData({ id, text, lines });
}
// Chart records are a plain, acyclic value tree. References between records are IDs.
export function freezeChartData(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value))
            freezeChartData(child);
        Object.freeze(value);
    }
    return value;
}
/** Source offsets where an omitted event or unexpanded instruction can interrupt written adjacency. */
export function chordGapOffsets(chart) {
    const codes = new Set(['ambiguous-row', 'malformed-markup', 'ambiguous-token', 'unknown-directive']);
    return [
        ...chart.diagnostics.filter(({ code }) => codes.has(code)).map(({ source }) => source.start),
        ...chart.directives.filter(({ kind }) => kind === 'repeat').map(({ source }) => source.start),
    ].sort((a, b) => a - b);
}
