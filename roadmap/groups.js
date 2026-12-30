export function expandGroup(chart, groupId) {
    const groups = new Map(chart.groups.map((group) => [group.id, group]));
    const events = new Map(chart.chords.map((event) => [event.id, event]));
    if (groups.size !== chart.groups.length || events.size !== chart.chords.length) {
        throw new Error('Duplicate roadmap group or chord identifier');
    }
    const active = new Set();
    function expand(group) {
        if (group.revisionId !== chart.revision.id || active.has(group.id) || group.members.length === 0) {
            throw new Error('Invalid roadmap group revision, cycle or empty group');
        }
        active.add(group.id);
        const result = [];
        for (const member of group.members) {
            if (member.kind === 'group') {
                const child = groups.get(member.id);
                if (!child)
                    throw new Error('Missing child group');
                for (const event of expand(child))
                    result.push(event);
            }
            else {
                const event = events.get(member.id);
                if (!event || event.source.revisionId !== group.revisionId)
                    throw new Error('Invalid chord reference');
                result.push(event);
            }
        }
        active.delete(group.id);
        if (!isContiguous(result) ||
            JSON.stringify(group.sectionIds) !== JSON.stringify([...new Set(result.map((event) => event.sectionId))])) {
            throw new Error('Group chord order or section references are invalid');
        }
        return result;
    }
    const group = groups.get(groupId);
    if (!group)
        throw new Error('Missing roadmap group');
    return expand(group);
}
function isContiguous(events) {
    return events.length > 0 && events.every((event, index) => event.order === events[0].order + index);
}
function crossesSections(events) {
    return events.some((event) => event.sectionId !== events[0].sectionId);
}
export function applyCorrection(chart, previous, ranges, confirmedCrossing = false) {
    const covered = new Set();
    const added = ranges.map(({ kind, events, teach }) => {
        if (!isContiguous(events) || events.some((event) => chart.chords[event.order]?.id !== event.id || covered.has(event.id))) {
            throw new Error('Select adjacent, nonoverlapping chord events in this chart revision.');
        }
        const crosses = crossesSections(events);
        if (crosses && !confirmedCrossing)
            throw new Error('Confirm the grouping across section headings.');
        for (const event of events)
            covered.add(event.id);
        return {
            id: `${chart.revision.id}:owner:${events[0].order}:${events.at(-1).order}`,
            revisionId: chart.revision.id, format: chart.format, kind, eventIds: events.map((event) => event.id),
            ...(teach ? { teach } : {}), crossesSections: crosses, provenance: 'owner',
        };
    });
    const retained = previous.flatMap((entry) => {
        if (entry.revisionId !== chart.revision.id || (entry.format && entry.format !== chart.format) || !entry.eventIds.some((id) => covered.has(id)))
            return [entry];
        const runs = [];
        let run = [];
        for (const id of entry.eventIds) {
            if (covered.has(id)) {
                if (run.length)
                    runs.push(run);
                run = [];
            }
            else
                run.push(id);
        }
        if (run.length)
            runs.push(run);
        return runs.map((eventIds) => ({ ...entry, teach: false, id: `${entry.id}:remaining:${eventIds[0]}`, eventIds }));
    });
    return [...retained, ...added];
}
