// Textarea values collapse CRLF and CR to LF. Keep the raw draft independently.
export function editorText(raw) {
    return raw.replace(/\r\n?/g, '\n');
}
function rawOffset(raw, offset) {
    let index = 0;
    for (let position = 0; position < offset && index < raw.length; position += 1) {
        if (raw[index] === '\r' && raw[index + 1] === '\n')
            index += 1;
        index += 1;
    }
    return index;
}
export function pasteIntoDraft(raw, start, end, pasted) {
    return raw.slice(0, rawOffset(raw, start)) + pasted + raw.slice(rawOffset(raw, end));
}
export function editDraft(raw, edited) {
    const previous = editorText(raw);
    let start = 0;
    while (start < previous.length && previous[start] === edited[start])
        start += 1;
    let beforeEnd = previous.length;
    let afterEnd = edited.length;
    while (beforeEnd > start && afterEnd > start && previous[beforeEnd - 1] === edited[afterEnd - 1]) {
        beforeEnd -= 1;
        afterEnd -= 1;
    }
    return pasteIntoDraft(raw, start, beforeEnd, edited.slice(start, afterEnd));
}
