import { computed, Injectable, signal } from '@angular/core';

// Réglage de l'appareil, pas du compte : il survit à la déconnexion.
const KEY = 'readsAloud';
const SAMPLE = 'Je lirai mes réponses à voix haute.';
const ALERTS_KEY = 'readsAlerts';
const ALERTS_SAMPLE = 'Je dirai les alertes à voix haute.';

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

// Lit les réponses de la maison et ses alertes (deux réglages) avec la voix de l'appareil. À part, pour que les tests en mettent une fausse.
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
    readonly tellsAlerts = signal(localStorage.getItem(ALERTS_KEY) === '1');

    constructor() {
        const read = () => this.voices.set(this.synth?.getVoices() ?? []);
        read();
        this.synth?.addEventListener?.('voiceschanged', read);
        // Une alerte arrive sans geste : sans un premier appui depuis l'ouverture, le navigateur la ferait taire. La phrase vide est pour Safari.
        document.addEventListener('click', () => {
            if (this.tellsAlerts()) this.unlock();
        }, { once: true, capture: true });
    }

    // À appeler dans le geste même : Safari ne laisse parler qu'une page qui a commencé pendant un appui.
    turn(isOn: boolean) {
        this.isOn.set(isOn);
        this.keep(KEY, isOn);
        if (isOn) this.say(SAMPLE);
    }

    // Dans le geste même, comme `turn`.
    turnAlerts(isOn: boolean) {
        this.tellsAlerts.set(isOn);
        this.keep(ALERTS_KEY, isOn);
        if (isOn) this.tell(ALERTS_SAMPLE);
    }

    private keep(key: string, isOn: boolean) {
        if (isOn) localStorage.setItem(key, '1');
        else localStorage.removeItem(key);
        this.hush();
    }

    // À la suite de ce qui se lit déjà. Pendant qu'un micro écoute, rien, et rien plus tard non plus : la réponse reste écrite.
    say(text: string) {
        if (this.isOn() && this.micros.size === 0) this.speak(text);
    }

    // Une alerte. false : un micro écoute, à redire plus tard.
    tell(text: string): boolean {
        if (!this.tellsAlerts()) return true;
        if (this.micros.size > 0) return false;
        this.speak(text);
        return true;
    }

    private speak(text: string) {
        const voice = this.voice();
        if (!voice) return;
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
        // Aussitôt retirée : après une réouverture, c'est cet appui qui autorise Safari à lire la réponse.
        if (this.isOn()) this.unlock();
        this.hush();
    }

    // Une phrase vide, dite pendant un appui.
    private unlock() {
        this.synth?.speak(new SpeechSynthesisUtterance(''));
    }

    release(micro: object) {
        this.micros.delete(micro);
    }
}
