import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Voix } from '../../Models/voix.model';
import { MicroService, toWav } from '../../Services/micro.service';
import { VoixService } from '../../Services/voix.service';

const URL = 'api/v1/voix';
const LUMOS = 'api/v1/lumos';
const VOIX: Voix = { isInstalled: true, phrases: ['Allume tout', 'Éteins tout', 'Bonne nuit'], learned: 0, voices: 0 };
const APPRISE: Voix = { ...VOIX, learned: 3, voices: 1 };
// La voix de quelqu'un d'autre est apprise, pas celle du compte connecté.
const AUTRE: Voix = { ...VOIX, voices: 1 };
const REPONSE = { text: 'Il fait combien au salon', person: 'Léa', done: 'Salon : 20 °C.', missed: [], isDoorLocked: null, needsPhone: false };
const WAV = new Blob(['son'], { type: 'audio/wav' });

// Les pages dans l'application, avec ses vraies routes ; l'API, l'horloge et le micro sont simulés.
describe('Commande vocale', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;
    const recording = { stop: vi.fn(), cancel: vi.fn() };
    const micro = { start: vi.fn() };

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim() === label);

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label)!.click();
        await wait();
    }

    async function open(url: string, voix: Voix) {
        router.navigateByUrl(url);
        await wait(10);
        api.expectOne(URL).flush(voix);
        if (url === '/lumos') api.expectOne(LUMOS).flush({ lumos: [] });
        await wait();
    }

    // Une page quelconque ; ce qu'elle lit d'autre a ses propres tests et reste sans réponse.
    async function visit(url: string, voix: Voix) {
        router.navigateByUrl(url);
        await wait(10);
        api.expectOne(URL).flush(voix);
        await wait();
    }

    // Toucher, parler, toucher ; rend l'appel qui porte l'enregistrement.
    async function speak(label: string, url: string) {
        await press(label);
        await press("J'ai fini");
        const request = api.expectOne(url);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toBe(WAV);
        return request;
    }

    beforeEach(() => {
        vi.useFakeTimers();
        recording.stop.mockReset().mockResolvedValue(WAV);
        recording.cancel.mockReset();
        micro.start.mockReset().mockResolvedValue(recording);
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes),
                { provide: MicroService, useValue: micro }, { provide: VoixService, useClass: VoixService }
            ]
        });
        api = TestBed.inject(HttpTestingController);
        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
    });

    afterEach(() => {
        fixture.destroy();
        vi.useRealTimers();
        // Les lectures des pages elles-mêmes ne comptent pas ici, celles de la voix si.
        api.match(r => !r.url.startsWith(URL));
        api.verify();
    });

    it('apprend la voix phrase après phrase, puis dit quoi en faire', async () => {
        await open('/voix', VOIX);
        for (const [i, phrase] of VOIX.phrases.entries()) {
            expect([text('h2'), text('.phrase')]).toEqual([`Phrase ${i + 1} sur 3`, `« ${phrase} »`]);
            (await speak('Lire la phrase', `${URL}/phrases`)).flush({ ...VOIX, learned: i + 1 });
            await wait();
        }
        expect(text('h2')).toBe('Votre voix est apprise');
        for (const order of ["Lance l'aspirateur", 'Quelle est la température du salon', "Je m'en vais"]) expect(text('section')).toContain(order);
        expect(button('Lire la phrase')).toBeUndefined();
    });

    it('une phrase refusée dit pourquoi et reste à lire', async () => {
        await open('/voix', { ...VOIX, learned: 1 });
        (await speak('Lire la phrase', `${URL}/phrases`)).flush({ message: "Je n'ai pas bien entendu" }, { status: 422, statusText: 'x' });
        await wait();
        expect([text('[role=alert]'), text('h2')]).toEqual(["Je n'ai pas bien entendu", 'Phrase 2 sur 3']);
        await press('Lire la phrase');
        expect(text('[role=alert]')).toBeNull();
    });

    it('efface la voix, après confirmation', async () => {
        await open('/voix', APPRISE);
        await press('Effacer ma voix');
        api.expectNone(r => r.method === 'DELETE');
        await press('Confirmer');
        api.expectOne(r => r.method === 'DELETE' && r.url === URL).flush('');
        await wait();
        api.expectOne(URL).flush(VOIX);
        await wait();
        expect(text('h2')).toBe('Phrase 1 sur 3');
        expect(button('Effacer ma voix')).toBeUndefined();
    });

    it('un ordre part et la réponse se lit : qui, quoi, et les lampes qui manquent', async () => {
        await open('/lumos', APPRISE);
        const order = await speak('Parler', `${URL}/ordre`);
        expect(button('Un instant…')!.getAttribute('aria-disabled')).toBe('true');
        // Le premier ordre attend les modèles : plus long que les autres appels.
        await wait(30_000);
        expect(order.cancelled).toBe(false);
        order.flush({ text: 'Éteins tout', person: 'Léa', done: 'Éteint : Plafonnier.', missed: [], isDoorLocked: null, needsPhone: false });
        await wait();
        expect([text('app-parler .heard'), button('Parler') !== undefined]).toEqual(['Léa : « Éteins tout ». Éteint : Plafonnier.', true]);

        (await speak('Parler', `${URL}/ordre`)).flush({
            text: 'Bonne nuit', person: 'Léa', done: 'Ambiance « Bonne nuit » lancée.', missed: [{ card: 'grenier', id: 'spot', message: 'x' }],
            isDoorLocked: null, needsPhone: false
        });
        await wait();
        expect(text('app-parler [role=alert]')).toBe('Sans réponse : spot (carte grenier).');

        (await speak('Parler', `${URL}/ordre`)).flush({
            text: 'Bonne nuit', person: 'Léa', done: 'Ambiance « Bonne nuit » lancée.', missed: [], isDoorLocked: false, needsPhone: false
        });
        await wait();
        expect(text('app-parler [role=alert]')).toBe("La porte n'est pas verrouillée : la serrure ne répond pas.");

        (await speak('Parler', `${URL}/ordre`)).flush({ message: 'Voix non reconnue : rien n’a été fait.' }, { status: 403, statusText: 'x' });
        await wait();
        expect([text('app-parler [role=alert]'), text('app-parler .heard')]).toEqual(['Voix non reconnue : rien n’a été fait.', '']);
        expect(router.url).toBe('/lumos');
    });

    it('une phrase à redire montre le conseil sur sa propre ligne, effacé quand on reparle', async () => {
        await open('/lumos', APPRISE);
        const message = '« La nuit » : Je ne connais pas « nuit ».\nPour cette ambiance, « lance l’ambiance Bonne nuit » s’entend mieux.';
        (await speak('Parler', `${URL}/ordre`)).flush({ message }, { status: 422, statusText: 'x' });
        await wait();
        const alert = page.querySelector<HTMLElement>('app-parler [role=alert]')!;
        expect(alert.textContent).toBe(message);
        expect(getComputedStyle(alert).whiteSpace).toContain('pre-line');
        expect(button('Confirmer')).toBeUndefined();
        await press('Parler');
        expect(text('app-parler [role=alert]')).toBeNull();
    });

    it('un réveil demandé à la voix : rien avant « Confirmer », et un refus garde la proposition', async () => {
        const proposal = { action: 'set', lamp: { card: 'demo', id: 'bande' }, date: '2030-01-16', time: '07:00' };
        const reply = { ...REPONSE, text: 'Réveille-moi à sept heures', done: 'Réveil demain, à 7 h : Bande LED. À confirmer.', proposal };
        const confirmed = () => api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/reveils/confirm');
        await open('/lumos', APPRISE);
        (await speak('Parler', `${URL}/ordre`)).flush(reply);
        await wait();
        api.expectNone('api/v1/reveils/confirm');
        await press('Confirmer');
        confirmed().flush({ message: 'Cette heure est passée.' }, { status: 409, statusText: 'x' });
        await wait();
        expect([text('app-parler [role=alert]'), text('app-parler .heard')]).toEqual(['Cette heure est passée.', `Léa : « ${reply.text} ». ${reply.done}`]);
        await press('Confirmer');
        const request = confirmed();
        expect(request.request.body).toEqual(proposal);
        request.flush({ done: 'Réveil réglé pour demain, à 7 h : Bande LED.' });
        await wait();
        expect([text('app-parler .heard'), button('Confirmer')]).toEqual(['Réveil réglé pour demain, à 7 h : Bande LED.', undefined]);

        // Un autre ordre, ou fermer : la proposition s'en va.
        (await speak('Parler', `${URL}/ordre`)).flush(reply);
        await wait();
        page.querySelector<HTMLButtonElement>('[aria-label="Fermer la réponse"]')!.click();
        await wait();
        expect([button('Confirmer'), text('app-parler .heard')]).toEqual([undefined, '']);
    });

    it('une pause demandée à la voix se confirme aussi, auprès des règles', async () => {
        const proposal = { action: 'pause', rooms: ['Salon'], minutes: 120 };
        await open('/lumos', APPRISE);
        (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, done: 'Règles en pause pendant 2 h : Salon. À confirmer.', proposal });
        await wait();
        await press('Confirmer');
        const request = api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/regles/pause/confirm');
        expect(request.request.body).toEqual(proposal);
        request.flush({ done: 'Règles en pause pendant 2 h : Salon.' });
        await wait();
        expect([text('app-parler .heard'), button('Confirmer')]).toEqual(['Règles en pause pendant 2 h : Salon.', undefined]);
    });

    it('un horaire à sauter ou à rétablir se confirme aussi, auprès des horaires', async () => {
        await open('/lumos', APPRISE);
        for (const action of ['skip', 'restore']) {
            const proposal = { action, horaires: [{ id: 'h1', day: '2030-01-15' }] };
            (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, done: "Aujourd'hui, à 23 h : Bonne nuit. À confirmer.", proposal });
            await wait();
            await press('Confirmer');
            const request = api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/horaires/confirm');
            expect(request.request.body).toEqual(proposal);
            request.flush({ done: `Fait : ${action}.` });
            await wait();
            expect([text('app-parler .heard'), button('Confirmer')]).toEqual([`Fait : ${action}.`, undefined]);
        }
    });

    it('« mais bonne nuit » se confirme auprès des ambiances, et dit ce qui a manqué', async () => {
        const proposal = { action: 'launch', ambiance: 'a1' };
        await open('/lumos', APPRISE);
        (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, text: 'Mais bonne nuit', done: 'Lancer l’ambiance « Bonne nuit » ? À confirmer.', proposal });
        await wait();
        expect(text('app-parler .heard')).toBe('Léa : « Mais bonne nuit ». Lancer l’ambiance « Bonne nuit » ? À confirmer.');
        api.expectNone('api/v1/ambiances/confirm');
        await press('Confirmer');
        const request = api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/ambiances/confirm');
        expect(request.request.body).toEqual(proposal);
        request.flush({ done: 'Ambiance « Bonne nuit » lancée.', missed: [{ card: 'grenier', id: 'spot', message: 'x' }], isDoorLocked: false });
        await wait();
        expect([text('app-parler .heard'), button('Confirmer')]).toEqual(['Ambiance « Bonne nuit » lancée.', undefined]);
        expect(text('app-parler [role=alert]')).toBe("Sans réponse : spot (carte grenier). La porte n'est pas verrouillée : la serrure ne répond pas.");
    });

    it('« il sent le salon » se confirme auprès des lampes, et dit celles qui n’ont pas suivi', async () => {
        const proposal = { action: 'off', rooms: ['Salon'] };
        await open('/lumos', APPRISE);
        (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, text: 'Il sent le salon', done: 'Éteindre Salon ? À confirmer.', proposal });
        await wait();
        expect(text('app-parler .heard')).toBe('Léa : « Il sent le salon ». Éteindre Salon ? À confirmer.');
        api.expectNone('api/v1/lumos/confirm');
        await press('Confirmer');
        const request = api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/lumos/confirm');
        expect(request.request.body).toEqual(proposal);
        request.flush({ done: 'Éteint : Plafonnier.', missed: [{ card: 'grenier', id: 'spot', message: 'x' }] });
        await wait();
        expect([text('app-parler .heard'), button('Confirmer')]).toEqual(['Éteint : Plafonnier.', undefined]);
        expect(text('app-parler [role=alert]')).toBe('Sans réponse : spot (carte grenier).');
    });

    it('« allule le ventilateur » se confirme d’un toucher, rien ne part avant', async () => {
        const proposal = { action: 'switch', isActive: true, kind: 'plugs', items: [{ card: 'demo', id: 'ventilateur' }] };
        await open('/lumos', APPRISE);
        (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, text: 'Allule le ventilateur', done: 'Allumer Ventilateur ? À confirmer.', proposal });
        await wait();
        api.expectNone('api/v1/lumos/confirm');
        await press('Confirmer');
        const request = api.expectOne(r => r.method === 'POST' && r.url === 'api/v1/lumos/confirm');
        expect(request.request.body).toEqual(proposal);
        request.flush({ done: 'Allumé : Ventilateur.', missed: [] });
        await wait();
        expect([text('app-parler .heard'), button('Confirmer')]).toEqual(['Allumé : Ventilateur.', undefined]);
    });

    it('dans Lumos, rien si le serveur ne sait pas écouter ; seulement le lien si aucune voix n’est apprise', async () => {
        await open('/lumos', { ...VOIX, isInstalled: false });
        expect([text('app-parler'), text('app-lien-voix')]).toEqual(['', '']);
        await open('/voix', { ...VOIX, isInstalled: false });
        expect(text('.offline')).toContain("n'est pas installée");
        await open('/lumos', VOIX);
        expect([button('Parler'), text('app-lien-voix a')]).toEqual([undefined, 'Apprendre ma voix']);
    });

    it('le micro s’arrête seul au bout de 8 secondes', async () => {
        await open('/lumos', APPRISE);
        await press('Parler');
        await wait(7900);
        api.match(LUMOS);
        api.expectNone(`${URL}/ordre`);
        await wait(200);
        api.expectOne(`${URL}/ordre`);
    });

    it('le micro refusé : le dit, et on peut réessayer', async () => {
        micro.start.mockRejectedValueOnce(new Error('Le micro est refusé'));
        await open('/lumos', APPRISE);
        await press('Parler');
        expect(text('app-parler [role=alert]')).toBe('Le micro est refusé');
        recording.stop.mockRejectedValueOnce(new Error("Je n'ai rien entendu"));
        await press('Parler');
        await press("J'ai fini");
        expect(text('app-parler [role=alert]')).toBe("Je n'ai rien entendu");
        expect(button('Parler')).toBeDefined();
    });

    it('« Parler » retiré : le micro se ferme, même si l’autorisation arrive après', async () => {
        await open('/lumos', AUTRE);
        await press('Parler');
        await open('/voix', AUTRE);
        expect(recording.cancel).toHaveBeenCalledTimes(1);

        let allow!: (value: typeof recording) => void;
        micro.start.mockReturnValueOnce(new Promise(resolve => allow = resolve));
        await open('/lumos', AUTRE);
        await press('Parler');
        await open('/voix', AUTRE);
        allow(recording);
        await wait(9000);
        expect(recording.cancel).toHaveBeenCalledTimes(2);
        api.expectNone(`${URL}/ordre`);
    });

    it('« Parler » est sur chaque page ; la réponse se ferme, ou s’en va avec la page', async () => {
        for (const url of ['/ambiances', '/capteurs', '/regles', '/robot', '/porte', '/journal', '/infos', '/mot-de-passe', '/lumos', '/voix']) {
            await visit(url, APPRISE);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect([url, text('app-parler .heard')]).toEqual([url, 'Léa : « Il fait combien au salon ». Salon : 20 °C.']);
        }
        page.querySelector<HTMLButtonElement>('[aria-label="Fermer la réponse"]')!.click();
        await wait();
        expect([text('app-parler .heard'), page.querySelector('[aria-label="Fermer la réponse"]')]).toEqual(['', null]);

        (await speak('Parler', `${URL}/ordre`)).flush({ message: 'Voix non reconnue' }, { status: 403, statusText: 'x' });
        await wait();
        expect(text('app-parler [role=alert]')).toBe('Voix non reconnue');
        await visit('/robot', APPRISE);
        expect(text('app-parler [role=alert]')).toBeNull();
    });

    it('changer de page en parlant ne coupe ni la phrase, ni l’ordre parti', async () => {
        await visit('/robot', APPRISE);
        await press('Parler');
        await visit('/ambiances', APPRISE);
        expect(recording.cancel).not.toHaveBeenCalled();
        await press("J'ai fini");
        await visit('/infos', APPRISE);
        api.expectOne(`${URL}/ordre`).flush(REPONSE);
        await wait();
        expect(text('app-parler .heard')).toContain('20 °C');
    });

    it('un ordre suivi relit aussitôt la page ouverte', async () => {
        for (const [url, route, delay] of [['/robot', 'robot', 0], ['/journal', 'journal', 0], ['/porte', 'porte', 0], ['/lumos', 'lumos', 0], ['/regles', 'regles', 2000]] as const) {
            await visit(url, APPRISE);
            const order = await speak('Parler', `${URL}/ordre`);
            const reads = () => api.match(r => r.method === 'GET' && r.url.startsWith(`api/v1/${route}`)).length;
            reads();
            order.flush(REPONSE);
            await wait(delay);
            expect([url, reads()]).toEqual([url, 1]);
        }
    });

    it('sur « Ma voix », un seul micro tant que la voix n’est pas apprise, puis « Parler » aussitôt', async () => {
        await open('/voix', { ...AUTRE, learned: 2 });
        expect(button('Parler')).toBeUndefined();
        (await speak('Lire la phrase', `${URL}/phrases`)).flush(APPRISE);
        await wait();
        expect([button('Lire la phrase'), button('Parler') !== undefined]).toEqual([undefined, true]);
    });

    it('API muette à l’ouverture : « Parler » vient dès qu’elle répond', async () => {
        router.navigateByUrl('/mot-de-passe');
        await wait(10);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait(9000);
        api.expectNone(URL);
        await wait(1000);
        api.expectOne(URL).flush(APPRISE);
        await wait();
        expect(button('Parler')).toBeDefined();
    });

    // Le réglage est lu à l'ouverture : le poser avant `reopen`.
    describe('lire les réponses à voix haute', () => {
        const box = () => page.querySelector<HTMLInputElement>('.aloud input');
        const LOCALE = { name: 'Voix du téléphone', lang: 'fr-FR', localService: true };
        // Le vrai appareil : une liste qui arrive après coup, et la vraie règle, rien pendant que le micro est ouvert.
        const synth = {
            said: [] as string[], voices: [LOCALE] as object[], changed: () => { }, isLive: false,
            getVoices: () => synth.voices,
            addEventListener: (_: string, listener: () => void) => synth.changed = listener,
            speak: vi.fn((utterance: { text: string }) => {
                if (synth.isLive && utterance.text) throw new Error(`Dit pendant que le micro écoute : ${utterance.text}`);
                if (utterance.text) synth.said.push(utterance.text);
            }),
            cancel: vi.fn()
        };
        const heard = () => synth.said.splice(0);

        async function reopen(isOn: boolean) {
            fixture.destroy();
            if (isOn) localStorage.setItem('readsAloud', '1');
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes),
                    { provide: MicroService, useValue: micro }, { provide: VoixService, useClass: VoixService }
                ]
            });
            api = TestBed.inject(HttpTestingController);
            router = TestBed.inject(Router);
            fixture = TestBed.createComponent(AppComponent);
            page = fixture.nativeElement;
        }

        beforeEach(() => {
            Object.assign(synth, { said: [], voices: [LOCALE], isLive: false });
            synth.speak.mockClear();
            synth.cancel.mockClear();
            vi.stubGlobal('speechSynthesis', synth);
            vi.stubGlobal('SpeechSynthesisUtterance', class { voice = null; lang = ''; constructor(readonly text: string) { } });
            micro.start.mockImplementation(async () => {
                synth.isLive = true;
                return recording;
            });
            recording.stop.mockImplementation(async () => {
                synth.isLive = false;
                return WAV;
            });
        });

        afterEach(() => vi.unstubAllGlobals());

        it('coupé au départ : rien ne se dit ; coché, il se dit et se retient sur cet appareil', async () => {
            await reopen(false);
            await open('/voix', APPRISE);
            expect(box()!.checked).toBe(false);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(text('app-parler .heard')).toContain('20 °C');
            expect(synth.speak).not.toHaveBeenCalled();

            box()!.click();
            await wait();
            // La réponse déjà écrite ne se relit pas.
            expect([heard(), localStorage.getItem('readsAloud')]).toEqual([['Je lirai mes réponses à voix haute.'], '1']);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(heard()).toEqual(['Salon, 20 degrés.']);

            synth.cancel.mockClear();
            box()!.click();
            await wait();
            expect([synth.cancel.mock.calls.length, localStorage.getItem('readsAloud')]).toEqual([1, null]);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(heard()).toEqual([]);
        });

        it('dit aussi ce qui a manqué et les refus, une fois chacun', async () => {
            await reopen(true);
            await open('/lumos', APPRISE);
            (await speak('Parler', `${URL}/ordre`)).flush({
                ...REPONSE, done: 'Ambiance « Bonne nuit » lancée.', missed: [{ card: 'grenier', id: 'spot', message: 'x' }], isDoorLocked: false
            });
            await wait();
            expect(heard()).toEqual(['Ambiance Bonne nuit lancée.', 'Sans réponse, spot, carte grenier.', "La porte n'est pas verrouillée, la serrure ne répond pas."]);
            // Deux fois le même refus : deux fois dit.
            for (let i = 0; i < 2; i++) {
                (await speak('Parler', `${URL}/ordre`)).flush({ message: 'Voix non reconnue.' }, { status: 403, statusText: 'x' });
                await wait();
                expect(heard()).toEqual(['Voix non reconnue.']);
            }
            recording.stop.mockImplementationOnce(async () => {
                synth.isLive = false;
                throw new Error("Je n'ai rien entendu.");
            });
            await press('Parler');
            await press("J'ai fini");
            expect(heard()).toEqual(["Je n'ai rien entendu."]);
        });

        it('une proposition refusée puis confirmée : seul ce qui est nouveau se dit', async () => {
            await reopen(true);
            await open('/lumos', APPRISE);
            const proposal = { action: 'pause', rooms: ['Salon'], minutes: 120 };
            (await speak('Parler', `${URL}/ordre`)).flush({ ...REPONSE, done: 'Règles en pause pendant 2 h : Salon. À confirmer.', proposal });
            await wait();
            expect(heard()).toEqual(['Règles en pause pendant 2 heures, Salon.', 'À confirmer.']);
            const confirmed = () => api.expectOne('api/v1/regles/pause/confirm');
            await press('Confirmer');
            confirmed().flush({ message: 'Trop tard.' }, { status: 409, statusText: 'x' });
            await wait();
            expect(heard()).toEqual(['Trop tard.']);
            await press('Confirmer');
            confirmed().flush({ done: 'Règles en pause : Salon.' });
            await wait();
            expect(heard()).toEqual(['Règles en pause, Salon.']);
        });

        it('parler, fermer ou changer de page la fait taire', async () => {
            await reopen(true);
            await open('/lumos', APPRISE);
            const order = async () => {
                (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
                await wait();
                synth.cancel.mockClear();
            };
            await order();
            // Avant que le micro ne s'ouvre.
            micro.start.mockImplementationOnce(async () => {
                expect(synth.cancel).toHaveBeenCalled();
                return recording;
            });
            await press('Parler');
            expect(micro.start).toHaveBeenCalledTimes(2);
            await press("J'ai fini");
            api.expectOne(`${URL}/ordre`).flush(REPONSE);
            await wait();
            synth.cancel.mockClear();
            page.querySelector<HTMLButtonElement>('[aria-label="Fermer la réponse"]')!.click();
            expect(synth.cancel).toHaveBeenCalled();
            await order();
            await visit('/robot', APPRISE);
            expect(synth.cancel).toHaveBeenCalled();
        });

        it('une réponse qui arrive pendant qu’un autre micro écoute reste écrite, et ne se dit pas après', async () => {
            await reopen(true);
            await visit('/robot', AUTRE);
            const order = await speak('Parler', `${URL}/ordre`);
            // La page « Ma voix » a son propre micro.
            await visit('/voix', AUTRE);
            await press('Lire la phrase');
            order.flush(REPONSE);
            await wait();
            expect([text('app-parler .heard'), heard()]).toEqual(['Léa : « Il fait combien au salon ». Salon : 20 °C.', []]);
            // Quitter la page ferme ce micro : la maison peut de nouveau parler.
            await visit('/robot', AUTRE);
            synth.isLive = false;
            expect(heard()).toEqual([]);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(heard()).toEqual(['Salon, 20 degrés.']);
        });

        it('seulement une voix française de l’appareil : jamais une voix sur Internet', async () => {
            synth.voices = [];
            await reopen(true);
            await open('/voix', APPRISE);
            expect([box()!.disabled, page.textContent!.includes("n'a pas de voix française")]).toEqual([true, true]);
            synth.voices = [{ ...LOCALE, lang: 'en-US' }, { ...LOCALE, localService: false }];
            synth.changed();
            await wait();
            expect(box()!.disabled).toBe(true);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(heard()).toEqual([]);

            const quebec = { ...LOCALE, lang: 'fr_CA' };
            synth.voices = [quebec];
            synth.changed();
            await wait();
            expect([box()!.disabled, box()!.checked]).toEqual([false, true]);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(synth.speak.mock.lastCall![0]).toMatchObject({ voice: quebec, lang: 'fr-CA' });
            synth.voices = [quebec, LOCALE, { ...LOCALE, name: 'Choisie', default: true }];
            synth.changed();
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect(synth.speak.mock.lastCall![0]).toMatchObject({ voice: { name: 'Choisie' } });
        });

        it('un navigateur sans voix : tout marche, rien à cocher', async () => {
            vi.unstubAllGlobals();
            await reopen(true);
            await open('/voix', APPRISE);
            (await speak('Parler', `${URL}/ordre`)).flush(REPONSE);
            await wait();
            expect([box()!.disabled, box()!.checked, text('app-parler .heard')]).toEqual([true, false, 'Léa : « Il fait combien au salon ». Salon : 20 °C.']);
        });
    });

    it('écrit un WAV 16 bits, mono, 16 kHz', async () => {
        const wav = toWav(new Float32Array([0, 1, -1, 2]));
        expect([wav.type, wav.size]).toEqual(['audio/wav', 52]);
        const view = new DataView(await new Promise<ArrayBuffer>(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.readAsArrayBuffer(wav);
            vi.runAllTimersAsync();
        }));
        const name = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map(i => view.getUint8(at + i)));
        expect([name(0), view.getUint32(4, true), name(8), name(12), name(36)]).toEqual(['RIFF', 44, 'WAVE', 'fmt ', 'data']);
        expect([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true), view.getUint32(40, true)])
            .toEqual([1, 1, 16000, 16, 8]);
        expect([44, 46, 48, 50].map(at => view.getInt16(at, true))).toEqual([0, 32767, -32767, 32767]);
    });
});
