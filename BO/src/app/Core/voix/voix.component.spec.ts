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

const URL = 'api/v1/voix';
const LUMOS = 'api/v1/lumos';
const VOIX: Voix = { isInstalled: true, phrases: ['Allume tout', 'Éteins tout', 'Bonne nuit'], learned: 0, voices: 0 };
const APPRISE: Voix = { ...VOIX, learned: 3, voices: 1 };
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
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')].find(b => b.textContent!.trim() === label);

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
                { provide: MicroService, useValue: micro }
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
        api.match(LUMOS);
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

    it('dans Lumos, un ordre part et la réponse se lit : qui, quoi, et les lampes qui manquent', async () => {
        await open('/lumos', APPRISE);
        const order = await speak('Parler', `${URL}/ordre`);
        expect(button('Un instant…')!.getAttribute('aria-disabled')).toBe('true');
        // Le premier ordre attend les modèles : plus long que les autres appels.
        await wait(30_000);
        expect(order.cancelled).toBe(false);
        order.flush({ text: 'Éteins tout', person: 'Léa', done: 'Éteint : Plafonnier.', missed: [], isDoorLocked: null, needsPhone: false });
        await wait();
        expect([text('[role=status]'), button('Parler') !== undefined]).toEqual(['Léa : « Éteins tout ». Éteint : Plafonnier.', true]);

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
        expect([text('app-parler [role=alert]'), text('[role=status]')]).toEqual(['Voix non reconnue : rien n’a été fait.', '']);
        expect(router.url).toBe('/lumos');
    });

    it('dans Lumos, rien si le serveur ne sait pas écouter ; seulement le lien si aucune voix n’est apprise', async () => {
        await open('/lumos', { ...VOIX, isInstalled: false });
        expect(text('app-parler')).toBe('');
        await open('/voix', { ...VOIX, isInstalled: false });
        expect(text('.offline')).toContain("n'est pas installée");
        await open('/lumos', VOIX);
        expect([button('Parler'), text('app-parler a')]).toEqual([undefined, 'Apprendre ma voix']);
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
        expect(text('app-micro [role=alert]')).toBe('Le micro est refusé');
        recording.stop.mockRejectedValueOnce(new Error("Je n'ai rien entendu"));
        await press('Parler');
        await press("J'ai fini");
        expect(text('app-micro [role=alert]')).toBe("Je n'ai rien entendu");
        expect(button('Parler')).toBeDefined();
    });

    it('page quittée : le micro se ferme, même si l’autorisation arrive après', async () => {
        await open('/lumos', APPRISE);
        await press('Parler');
        await open('/voix', APPRISE);
        expect(recording.cancel).toHaveBeenCalledTimes(1);

        let allow!: (value: typeof recording) => void;
        micro.start.mockReturnValueOnce(new Promise(resolve => allow = resolve));
        await open('/lumos', APPRISE);
        await press('Parler');
        await open('/voix', APPRISE);
        allow(recording);
        await wait(9000);
        expect(recording.cancel).toHaveBeenCalledTimes(2);
        api.expectNone(`${URL}/ordre`);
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
