import { Injectable } from '@angular/core';

// Ce que l'API attend : WAV, 16 bits, mono, 16 kHz.
const SAMPLE_RATE = 16000;

export interface Recording {
    // Rend le WAV et libère le micro.
    stop(): Promise<Blob>;
    // Oublie tout et libère le micro.
    cancel(): void;
}

export function toWav(samples: Float32Array): Blob {
    const view = new DataView(new ArrayBuffer(44 + 2 * samples.length));
    const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF');
    view.setUint32(4, view.byteLength - 8, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    // PCM, un canal.
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SAMPLE_RATE, true);
    view.setUint32(28, 2 * SAMPLE_RATE, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, 2 * samples.length, true);
    samples.forEach((x, i) => view.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true));
    return new Blob([view.buffer as ArrayBuffer], { type: 'audio/wav' });
}

// Le micro de l'appareil. À part, pour que les tests en mettent un faux.
@Injectable({
    providedIn: 'root'
})
export class MicroService {

    // Lève une Error dont le message se montre tel quel.
    async start(): Promise<Recording> {
        // Absent hors HTTPS (sauf localhost).
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            throw new Error("Ce navigateur ne donne pas accès au micro : ouvrez l'application en HTTPS.");
        }
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
        } catch (err) {
            throw new Error((err as DOMException).name === 'NotAllowedError'
                ? "Le micro est refusé : autorisez-le pour ce site dans les réglages du navigateur."
                : 'Aucun micro utilisable sur cet appareil.');
        }
        const release = () => stream.getTracks().forEach(track => track.stop());
        try {
            const recorder = new MediaRecorder(stream);
            const parts: Blob[] = [];
            recorder.addEventListener('dataavailable', event => parts.push(event.data));
            const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
            recorder.start();
            return {
                stop: async () => {
                    // Déjà arrêté : le micro a été débranché. Garder ce qu'il a donné.
                    if (recorder.state !== 'inactive') recorder.stop();
                    await stopped;
                    release();
                    // Chaque navigateur a son format ; ce contexte le décode et le ramène à 16 kHz.
                    const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
                    try {
                        return toWav((await context.decodeAudioData(await new Blob(parts).arrayBuffer())).getChannelData(0));
                    } catch {
                        // Appui trop bref : rien à décoder.
                        throw new Error("Je n'ai rien entendu : parlez, puis touchez « J'ai fini ».");
                    }
                },
                cancel: () => {
                    if (recorder.state !== 'inactive') recorder.stop();
                    release();
                }
            };
        } catch {
            release();
            throw new Error('Aucun micro utilisable sur cet appareil.');
        }
    }
}
