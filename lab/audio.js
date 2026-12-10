export function midiFrequency(midi) {
    return 440 * 2 ** ((midi - 69) / 12);
}
export function createPlayback(onPlaying) {
    let context;
    let active = [];
    let request = 0;
    function stop() {
        request += 1;
        const previous = active;
        active = [];
        for (const voice of previous)
            voice.stop();
        onPlaying(false);
    }
    async function play(notes) {
        stop();
        const current = request;
        try {
            context ??= new AudioContext();
            const audio = context;
            await audio.resume();
            if (current !== request)
                return;
            const start = audio.currentTime;
            const level = 0.18 / notes.length;
            for (const midi of notes) {
                const voice = audio.createOscillator();
                const envelope = audio.createGain();
                voice.type = 'triangle';
                voice.frequency.value = midiFrequency(midi);
                envelope.gain.setValueAtTime(0, start);
                envelope.gain.linearRampToValueAtTime(level, start + 0.025);
                envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.65);
                voice.connect(envelope);
                envelope.connect(audio.destination);
                voice.onended = () => {
                    voice.disconnect();
                    envelope.disconnect();
                    if (current !== request)
                        return;
                    active = active.filter((oscillator) => oscillator !== voice);
                    if (active.length === 0)
                        onPlaying(false);
                };
                voice.start(start);
                active.push(voice);
                voice.stop(start + 0.67);
            }
            onPlaying(active.length > 0);
        }
        catch (error) {
            if (current !== request)
                return;
            stop();
            throw error;
        }
    }
    return { play, stop };
}
