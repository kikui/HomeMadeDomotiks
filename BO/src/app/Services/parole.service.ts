import { computed, Injectable, signal } from '@angular/core';

// Réglage de l'appareil, pas du compte : il survit à la déconnexion.
const KEY = 'readsAloud';
const SAMPLE = 'Je lirai mes réponses à voix haute.';

// Ce qui s'écrit court se dit en entier ; une phrase par morceau.
export function toSpeech(text: string): string[] {
    const plural = (count: string, word: string) => `${count} ${word}${parseFloat(count.replace(',', '.')) >= 2 ? 's' : ''}`;
    return text
        .replace(/\b(\d{1,2}):(\d\d)\b/g, '$1 h $2')
        .replace(/\b0(\d) h\b/g, '$1 h')
        .replace(/(\d+)\s*h\b(?:\s*(\d\d)\b)?/g, (_, hours, minutes) =>
            plural(hours, 'heure') + (Number(minutes) ? ` ${Number(minutes)}` : ''))
        .replace(/(\d+)\s*min\b/g, (_, count) => plural(count, 'minute'))
        .replace(/(^|[\s(])[-−](?=\d)/g, '$1moins ')
        .replace(/(\d+(?:,\d+)?)\s*°C?/g, (_, count) => plural(count, 'degré'))
        .replace(/\s*%/g, ' pour cent')
        .replace(/\s*[«»“”]\s*/g, ' ')
        .replace(/\s+[:–—]\s+|\s*[()]\s*/g, ', ')
        .split(/\n+|(?<=[.!?])\s+/)
        .map(part => part.replace(/\s+/g, ' ').replace(/(?:\s*,)+/g, ',').replace(/,\s*(?=[.!?])/g, '').replace(/\s+(?=[.,])/g, '').replace(/^[\s,]+|[\s,]+$/g, ''))
        .filter(part => /[\p{L}\d]/u.test(part));
}

// Lit les réponses de la maison avec la voix de l'appareil. À part, pour que les tests en mettent une fausse.
@Injectable({
    providedIn: 'root'
})
export class ParoleService {

    private readonly synth = typeof SpeechSynthesisUtterance === 'undefined' ? undefined : globalThis.speechSynthesis;
    // Souvent vide à l'ouverture : la liste arrive un peu après.
    private readonly voices = signal<SpeechSynthesisVoice[]>([]);
    // Une voix française de l'appareil même : les autres envoient le texte à un service sur Internet.
    private readonly voice = computed(() => {
        const french = this.voices().filter(({ lang, localService }) => localService && /^fr(?:[-_]|$)/i.test(lang));
        const best = french.filter(({ lang }) => /^fr[-_]FR/i.test(lang));
        return best.find(voice => voice.default) ?? best[0] ?? french[0];
    });
    private readonly micros = new Set<object>();

    readonly canRead = computed(() => !!this.voice());
    readonly isOn = signal(localStorage.getItem(KEY) === '1');

    constructor() {
        const read = () => this.voices.set(this.synth?.getVoices() ?? []);
        read();
        this.synth?.addEventListener?.('voiceschanged', read);
    }

    // À appeler dans le geste même : Safari ne laisse parler qu'une page qui a commencé pendant un appui.
    turn(isOn: boolean) {
        this.isOn.set(isOn);
        if (isOn) localStorage.setItem(KEY, '1');
        else localStorage.removeItem(KEY);
        this.hush();
        if (isOn) this.say(SAMPLE);
    }

    // À la suite de ce qui se lit déjà. Pendant qu'un micro écoute, rien, et rien plus tard non plus : la réponse reste écrite.
    say(text: string) {
        const voice = this.voice();
        if (!this.isOn() || !voice || this.micros.size > 0) return;
        for (const part of toSpeech(text)) {
            const utterance = new SpeechSynthesisUtterance(part);
            utterance.voice = voice;
            utterance.lang = voice.lang.replace('_', '-');
            this.synth!.speak(utterance);
        }
    }

    hush() {
        this.synth?.cancel();
    }

    // Un micro s'ouvre : se taire avant, sinon la maison s'entendrait elle-même.
    listen(micro: object) {
        this.micros.add(micro);
        // Une phrase vide, aussitôt retirée : après une réouverture, c'est cet appui qui autorise Safari à lire la réponse.
        if (this.isOn() && this.synth) this.synth.speak(new SpeechSynthesisUtterance(''));
        this.hush();
    }

    release(micro: object) {
        this.micros.delete(micro);
    }
}
