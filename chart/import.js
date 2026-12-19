import { classifyChordNotation } from '../theory/chords.js';
import { CHART_PARSER_VERSION, CHART_SCHEMA_VERSION, freezeChartData, makeRevision, sourceText, } from './model.js';
import { chordProComments, chordProMetadata, directiveLine, hashComment, headingLabel, looksLikeChord, plainMetadataFields, repeatLine, repeatNames, sectionDirective, writtenChord, } from './syntax.js';
function detectedFormat(lines) {
    const chordPro = lines.findIndex((line) => {
        const directive = directiveLine.exec(line);
        if (directive && (directive[2] !== undefined || sectionDirective(directive[1].toLowerCase())))
            return true;
        return Array.from(line.matchAll(/\[([^\[\]]+)\]/gu)).some((match) => looksLikeChord(match[1]));
    });
    const plain = lines.findIndex((line) => plainMetadataFields(line).length > 0 || plainRow(line).chordRow);
    return { format: chordPro < 0 ? 'ultimate-guitar' : 'chordpro', ambiguousLine: chordPro >= 0 ? plain : -1 };
}
function rowTokens(text) {
    return Array.from(text.matchAll(/\|:|:\||\|+|(?:[^\s|:]|:(?!\|))+/gu), (match) => ({ symbol: match[0], index: match.index }));
}
const rowSeparator = /^(?:\|+|\|:|:\|)$/u;
const rowRepeat = /^(?:\|:|:\||[x×]\d+|\d+[x×])$/iu;
const ignoredToken = (token) => rowSeparator.test(token.symbol) || rowRepeat.test(token.symbol);
const asciiColumns = (prefix) => /^[\x20-\x7e]*$/u.test(prefix);
function plainRow(text) {
    const tokens = rowTokens(text);
    const musical = tokens.filter((token) => !ignoredToken(token));
    const hasCandidate = musical.some(({ symbol }) => looksLikeChord(symbol));
    const established = hasCandidate && musical.every(({ symbol }) => looksLikeChord(symbol));
    const recognized = musical.filter(({ symbol }) => writtenChord(symbol)).length;
    const markedGap = (symbol) => /^(?:[?…]+|\.{3,}|[A-Z][?]+)$/u.test(symbol);
    const fenced = rowSeparator.test(tokens[0]?.symbol ?? '') && rowSeparator.test(tokens.at(-1)?.symbol ?? '');
    const unresolved = musical.filter(({ symbol }) => !looksLikeChord(symbol));
    const establishedWithGaps = recognized >= 2 && ((fenced && recognized > unresolved.length) || unresolved.every(({ symbol }) => markedGap(symbol)));
    const loneArticle = musical.length === 1 && text.trim() === 'A' && tokens.length === 1;
    const chordRow = (established || establishedWithGaps) && !loneArticle;
    return {
        tokens,
        chordRow,
        ambiguous: loneArticle || (hasCandidate && !chordRow),
    };
}
function claimFor(name, value) {
    if (name === 'capo' && /^\d+$/u.test(value) && Number.isSafeInteger(Number(value))) {
        return { kind: 'capo', value: Number(value) };
    }
    if ((name === 'key' || name === 'tuning') && value.length > 0)
        return { kind: name, value };
    return undefined;
}
export function importChart(text, { format: formatChoice = 'auto', previous } = {}) {
    const revision = previous?.revision.text === text ? previous.revision : makeRevision(crypto.randomUUID(), text);
    const lines = revision.lines.map((line) => sourceText(revision, line.content));
    const detection = detectedFormat(lines);
    const format = formatChoice === 'auto' ? detection.format : formatChoice;
    const sections = [];
    const lyrics = [];
    const chords = [];
    const directives = [];
    const diagnostics = [];
    const claims = new Map();
    let activeSection;
    let block;
    function span(line, start, end) {
        return { revisionId: revision.id, start: line.content.start + start, end: line.content.start + end };
    }
    function diagnostic(code, message, source) {
        diagnostics.push({ code, message, source });
    }
    function section(label, line, heading) {
        const entry = {
            id: `${revision.id}:section:${line.content.start}`, label, ...(heading ? { heading } : {}),
            body: [], chords: [],
        };
        sections.push(entry);
        return entry;
    }
    function directive(kind, name, value, source) {
        const claim = kind === 'metadata' && value !== null ? claimFor(name, value) : undefined;
        directives.push({ kind, name, value, source, raw: sourceText(revision, source), ...(claim ? { claim } : {}) });
        if (claim) {
            const earlier = claims.get(claim.kind);
            if (earlier !== undefined && earlier !== claim.value) {
                diagnostic('conflicting-metadata', `Conflicting ${claim.kind} values. Both are preserved.`, source);
            }
            if (earlier === undefined)
                claims.set(claim.kind, claim.value);
        }
        else if (kind === 'metadata' && ['capo', 'key', 'tuning'].includes(name)) {
            diagnostic('invalid-metadata', `Unresolved ${name} metadata.`, source);
        }
    }
    function addChord(line, symbol, index, lyricAnchor, ambiguous = false) {
        const source = span(line, index, index + symbol.length);
        const prefix = sourceText(revision, span(line, 0, index));
        const notation = ambiguous ? undefined : classifyChordNotation(symbol);
        const interpretation = notation?.kind === 'supported'
            ? { status: 'recognized', written: notation.written }
            : notation?.kind === 'notation-only' ? { status: 'notation-only', written: notation.written }
                : { status: ambiguous ? 'ambiguous' : 'unsupported' };
        const occurrence = {
            id: `${revision.id}:chord:${source.start}`, sectionId: activeSection.id, order: chords.length,
            source, lineId: line.id, displayColumn: asciiColumns(prefix) ? prefix.length : null, symbol,
            interpretation,
            lyricAnchor,
        };
        chords.push(occurrence);
        activeSection.chords.push(occurrence.id);
        if (interpretation.status !== 'recognized') {
            diagnostic(ambiguous ? 'ambiguous-token' : 'unsupported-chord', ambiguous ? 'Unresolved chord token remains literal.' : 'Unsupported chord suffix or spelling is preserved.', source);
        }
    }
    function endBlock() {
        if (block)
            diagnostic('unmatched-section', 'Section start has no matching end.', block.source);
        block = undefined;
    }
    function parseChordProLine(line, value) {
        const tokens = Array.from(value.matchAll(/\[[^\[\]]*\]|[\[\]]/gu));
        if (tokens.some((token) => token[0].length === 1) || /^\s*\{/u.test(value)) {
            diagnostic('malformed-markup', 'Malformed or mixed markup is preserved as a literal line.', line.content);
            lyrics.push({ lineId: line.id, text: value, fragments: [line.content] });
            return;
        }
        const fragments = [];
        const textOutsideChords = value.replace(/\[([^\[\]]*)\]/gu, (token, inner) => looksLikeChord(inner.trim()) ? '' : token);
        const instrumental = /^[\s|:]*$/u.test(textOutsideChords);
        let previousEnd = 0;
        let offset = 0;
        for (const token of tokens) {
            const raw = token[0].slice(1, -1);
            const symbol = raw.trim();
            if (looksLikeChord(symbol)) {
                if (previousEnd < token.index)
                    fragments.push(span(line, previousEnd, token.index));
                offset += token.index - previousEnd;
                addChord(line, symbol, token.index + 1 + raw.length - raw.trimStart().length, instrumental ? { kind: 'instrumental' } : { kind: 'lyric', lineId: line.id, offset });
                previousEnd = token.index + token[0].length;
            }
            else if (symbol.length > 0) {
                addChord(line, symbol, token.index + 1 + raw.length - raw.trimStart().length, { kind: 'unresolved', reason: 'token', lineId: line.id }, true);
            }
            else {
                diagnostic('ambiguous-token', 'Empty brackets are preserved as literal text.', span(line, token.index, token.index + token[0].length));
            }
        }
        if (previousEnd < value.length)
            fragments.push(span(line, previousEnd, value.length));
        lyrics.push({ lineId: line.id, text: fragments.map((fragment) => sourceText(revision, fragment)).join(''), fragments });
    }
    const rows = format === 'ultimate-guitar' ? lines.map(plainRow) : [];
    // Unmarked UG headings need a following chord row. Other standalone words remain lyrics.
    const headers = lines.map((line, index) => {
        const marked = headingLabel(line, format);
        if (marked || format !== 'ultimate-guitar')
            return marked;
        const next = lines[index + 1]?.trim() === '' ? index + 2 : index + 1;
        const label = line.trim();
        if (rows[next]?.chordRow && /^(?:intro|verse|pre[ -]?chorus|chorus|bridge|solo|outro)(?:[ \t]+[1-9]\d*)?$/iu.test(label))
            return label;
        return undefined;
    });
    if (formatChoice === 'auto' && detection.ambiguousLine >= 0) {
        diagnostic('format-ambiguous', 'Mixed format clues. Check the detected format or select one manually.', revision.lines[detection.ambiguousLine].content);
    }
    for (const [index, line] of revision.lines.entries()) {
        const value = lines[index];
        const header = headers[index];
        const markup = directiveLine.exec(value);
        const metadata = format === 'ultimate-guitar' ? plainMetadataFields(value) : [];
        const name = markup?.[1]?.toLowerCase();
        const directedSection = name ? sectionDirective(name) : undefined;
        if (header || directedSection?.kind === 'start') {
            endBlock();
            const label = header ?? (markup?.[2]?.trim() || directedSection.label);
            activeSection = section(label, line, line.content);
            directive('section', name ?? 'heading', label, line.content);
            if (directedSection)
                block = { label: directedSection.label, source: line.content };
            continue;
        }
        if (directedSection?.kind === 'end') {
            directive('section', name, null, line.content);
            if (block?.label === directedSection.label) {
                block = undefined;
                activeSection = undefined;
            }
            else {
                diagnostic('unmatched-section', 'Section end has no matching open section.', line.content);
            }
            continue;
        }
        activeSection ??= section(null, line);
        activeSection.body.push(line.id);
        const comment = format === 'chordpro' ? hashComment.exec(value) : null;
        if (metadata.length > 0) {
            for (const field of metadata) {
                directive('metadata', field.name, field.value, span(line, field.start, field.end));
            }
        }
        else if (comment) {
            directive('comment', 'comment', comment[1].trim(), line.content);
        }
        else if (name) {
            const kind = chordProMetadata.has(name) ? 'metadata' : repeatNames.has(name) ? 'repeat'
                : chordProComments.has(name) ? 'comment' : 'unknown';
            directive(kind, name, markup?.[2]?.trim() ?? null, line.content);
            if (kind === 'unknown')
                diagnostic('unknown-directive', 'Unknown directive preserved verbatim.', line.content);
        }
        else if (repeatLine.test(value)) {
            directive('repeat', 'repeat', value.trim(), line.content);
        }
        else if (format === 'chordpro') {
            parseChordProLine(line, value);
        }
        else {
            const row = rows[index];
            if (!row.chordRow) {
                if (row.ambiguous)
                    diagnostic('ambiguous-row', 'Possible chords in a text row. The row was left as written.', line.content);
                lyrics.push({ lineId: line.id, text: value, fragments: [line.content] });
                continue;
            }
            const next = lines[index + 1];
            const nextLine = revision.lines[index + 1];
            const paired = nextLine && next?.trim() && !rows[index + 1].chordRow
                && !headers[index + 1] && plainMetadataFields(next).length === 0 && !directiveLine.test(next) && !repeatLine.test(next);
            for (const { symbol, index: column } of row.tokens) {
                const tokenSpan = span(line, column, column + symbol.length);
                if (rowRepeat.test(symbol)) {
                    directive('repeat', 'repeat', symbol, tokenSpan);
                }
                else if (!rowSeparator.test(symbol)) {
                    let anchor = { kind: 'instrumental' };
                    if (paired) {
                        if (!rows[index + 1].ambiguous && column <= next.length && asciiColumns(value.slice(0, column))
                            && asciiColumns(next.slice(0, column + 1))) {
                            anchor = { kind: 'lyric', lineId: nextLine.id, offset: column };
                        }
                        else {
                            anchor = { kind: 'unresolved', reason: 'column', lineId: nextLine.id };
                            diagnostic('alignment-unresolved', 'Ambiguous text, tab, Unicode or an out-of-range column prevents reliable lyric alignment.', tokenSpan);
                        }
                    }
                    addChord(line, symbol, column, anchor, !looksLikeChord(symbol));
                }
            }
        }
    }
    endBlock();
    return freezeChartData({
        schemaVersion: CHART_SCHEMA_VERSION, parserVersion: CHART_PARSER_VERSION,
        id: previous?.id ?? crypto.randomUUID(), revision, formatChoice, format, pitchFrame: 'unresolved',
        sections, lyrics, chords, directives, diagnostics, groups: [], timing: [],
    });
}
