import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Porte } from '../../Models/porte.model';
import { MicroService } from '../../Services/micro.service';
import { fromBase64Url, TelephoneService, toBase64Url } from '../../Services/telephone.service';
import { VoixService } from '../../Services/voix.service';
import { Refusal } from '../action';

const URL = 'api/v1/porte';
const VOIX = 'api/v1/voix';
const LUMOS = 'api/v1/lumos';
const PHONE = { id: 'cle', addedAt: '2030-01-15T11:00:00Z' };
const FERMEE: Porte = {
    name: "Porte d'entrée", isSimulated: true, isLocked: true, isOnline: true, lockAfterMinutes: 5, lockAt: null, lockProblem: null,
    canOpen: true, phone: PHONE, request: null, openings: []
};
const DEMANDE = { challenge: 'defi', person: 'Léa' };
const OUVERTURE = { at: '2030-01-15T11:05:00Z', person: 'Léa', isConfirmed: true };
const ORDRE = { text: 'Ouvre la porte', person: 'Léa', done: 'Confirmez sur votre téléphone.', missed: [], isDoorLocked: null, needsPhone: true };

// La page dans l'application, avec ses vraies routes ; l'API, l'horloge, le micro et le téléphone sont simulés.
describe('Page Porte', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let router: Router;
    const telephone = { create: vi.fn(), sign: vi.fn() };
    const micro = { start: vi.fn() };

    const text = (selector: string) => page.querySelector(selector)?.textContent?.trim() ?? null;
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim() === label);
    const isActive = (label: string) => button(label)!.getAttribute('aria-disabled') !== 'true';

    async function wait(ms = 0) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
    }

    async function press(label: string) {
        button(label)!.click();
        await wait();
    }

    async function reply(url: string, body: object, status = 200) {
        const request = api.expectOne(url);
        request.flush(body, { status, statusText: 'x' });
        await wait();
        return request.request;
    }

    async function open(changes: Partial<Porte> = {}, voices = 1) {
        router.navigateByUrl('/porte');
        await wait(10);
        await reply(URL, { ...FERMEE, ...changes });
        for (const request of api.match(VOIX)) request.flush({ isInstalled: true, phrases: ['a'], learned: 1, voices });
        await wait();
    }

    async function speak(answer: object) {
        await press('Parler');
        await press("J'ai fini");
        await reply(VOIX + '/ordre', answer);
    }

    beforeEach(() => {
        vi.useFakeTimers();
        telephone.create.mockReset();
        telephone.sign.mockReset();
        micro.start.mockReset().mockResolvedValue({ stop: async () => new Blob(['son']), cancel: () => { } });
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes),
                { provide: TelephoneService, useValue: telephone }, { provide: MicroService, useValue: micro },
                { provide: VoixService, useClass: VoixService }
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
        api.verify();
    });

    it('ouvre : la voix, la demande, le téléphone, puis la page montre la porte ouverte et l’ouverture', async () => {
        await open();
        expect([text('.status'), text('.request'), text('main ul')]).toEqual(['Verrouillée', null, null]);
        await speak(ORDRE);
        // Sans attendre la prochaine lecture.
        await reply(URL, { ...FERMEE, request: DEMANDE });
        expect(text('.request p')).toContain('la voix de Léa');
        expect(page.querySelector('app-parler a[href="/porte"]')).toBeNull();

        telephone.sign.mockResolvedValue({ signature: 's' });
        await press('Confirmer');
        expect(telephone.sign).toHaveBeenCalledExactlyOnceWith('defi', 'cle');
        const sent = await reply(URL + '/confirm', { ...FERMEE, isLocked: false, openings: [OUVERTURE, { ...OUVERTURE, at: PHONE.addedAt, isConfirmed: false }] });
        expect(sent.body).toEqual({ signature: 's' });
        expect([text('.status'), text('.request'), text('app-parler .heard')]).toEqual(['Ouverte', null, '']);
        const lines = [...page.querySelectorAll('main li')].map(li => li.textContent);
        expect(lines[0]).toMatch(/15 janvier à \d\d:05Léa$/);
        expect(lines[1]).toContain('la serrure n’a pas répondu');
    });

    it('une demande faite sur un autre appareil apparaît seule, et se refuse', async () => {
        await open();
        await wait(2000);
        await reply(URL, { ...FERMEE, request: DEMANDE });
        await press('Refuser');
        expect((await reply(URL + '/request', FERMEE)).method).toBe('DELETE');
        expect(text('.request')).toBeNull();
        expect(telephone.sign).not.toHaveBeenCalled();
    });

    it('le doigt peut prendre son temps ; un geste annulé ou refusé dit pourquoi et rien ne part', async () => {
        await open({ request: DEMANDE });
        let refuse!: (err: Error) => void;
        telephone.sign.mockReturnValueOnce(new Promise((_, reject) => refuse = reject));
        await press('Confirmer');
        for (let i = 0; i < 10; i++) {
            await wait(2000);
            await reply(URL, { ...FERMEE, request: DEMANDE });
        }
        expect([text('[role=alert]'), isActive('Confirmer')]).toEqual([null, false]);
        refuse(new Refusal('Rien n’a été confirmé'));
        await wait();
        expect([text('[role=alert]'), isActive('Confirmer')]).toEqual(['Rien n’a été confirmé', true]);

        telephone.sign.mockResolvedValue({});
        await press('Confirmer');
        await reply(URL + '/confirm', { message: "Ce n'est pas le téléphone enregistré" }, 403);
        expect([text('[role=alert]'), text('.status')]).toEqual(["Ce n'est pas le téléphone enregistré", 'Verrouillée']);
    });

    it('sans commande vocale sur le serveur : dit que la porte ne peut pas s’ouvrir', async () => {
        router.navigateByUrl('/porte');
        await wait(10);
        await reply(URL, FERMEE);
        await reply(VOIX, { isInstalled: false, phrases: [], learned: 0, voices: 0 });
        expect(text('.offline')).toContain("n'est pas installée");
        expect(button('Parler')).toBeUndefined();
        expect(isActive('Verrouiller')).toBe(true);
    });

    it('verrouille d’un geste, sans téléphone', async () => {
        await open({ isLocked: false, phone: null });
        await press('Verrouiller');
        await press('Verrouiller');
        await reply(URL + '/lock', { ...FERMEE, phone: null });
        expect(text('.status')).toBe('Verrouillée');
        expect(telephone.sign).not.toHaveBeenCalled();
    });

    it('ouverte : dit à quelle heure elle se verrouillera seule, ou ce qui l’en empêche', async () => {
        await open({ isLocked: false, lockAt: '2030-01-15T11:10:00Z' });
        expect(text('.auto')).toMatch(/^Se verrouillera seule à \d\d:10\.$/);
        await wait(2000);
        await reply(URL, { ...FERMEE, isLocked: false, lockAt: '2030-01-15T11:10:00Z', lockProblem: 'La serrure ne répond pas' });
        expect([text('.auto'), text('.offline')]).toEqual([null, "Elle n'a pas pu se verrouiller seule. Nouvel essai toutes les 10 secondes."]);
    });

    it('règle le délai ; « Jamais » s’envoie aussi, et un refus remet la liste au vrai réglage', async () => {
        await open({ lockAfterMinutes: 7 });
        const list = page.querySelector<HTMLSelectElement>('main select')!;
        const choose = async (value: string) => {
            list.value = value;
            list.dispatchEvent(new Event('change'));
            await wait();
        };
        expect([...list.options].map(option => option.text)).toEqual(['1 min', '2 min', '5 min', '7 min', '10 min', '30 min', 'Jamais']);
        expect(list.value).toBe('7');
        await choose('10');
        const sent = await reply(URL + '/settings', { ...FERMEE, lockAfterMinutes: 10 });
        expect([sent.method, sent.body, list.value]).toEqual(['PUT', { lockAfterMinutes: 10 }, '10']);
        await choose('');
        expect((await reply(URL + '/settings', { ...FERMEE, lockAfterMinutes: null })).body).toEqual({ lockAfterMinutes: null });
        expect([list.value, text('section[aria-labelledby=auto] .hint')]).toEqual(['', expect.stringContaining("Ouverte pendant l'absence")]);
        await choose('1');
        await reply(URL + '/settings', { message: 'Refusé' }, 403);
        expect([list.value, text('[role=alert]')]).toEqual(['', 'Refusé']);
    });

    it('enregistre ce téléphone, puis le retire avec son accord', async () => {
        await open({ phone: null });
        const setup = { challenge: 'neuf', user: { id: 'u', name: 'Léa' } };
        telephone.create.mockResolvedValue({ publicKey: 'p' });
        await press('Enregistrer ce téléphone');
        await reply(URL + '/phone/challenge', setup);
        expect(telephone.create).toHaveBeenCalledWith(setup);
        expect((await reply(URL + '/phone', FERMEE)).body).toEqual({ publicKey: 'p' });

        telephone.sign.mockResolvedValue({ signature: 's' });
        await press('Retirer ce téléphone');
        await reply(URL + '/phone/challenge', setup);
        expect(telephone.sign).toHaveBeenCalledWith('neuf', 'cle');
        await reply(URL + '/phone/remove', { ...FERMEE, phone: null });
        expect(button('Enregistrer ce téléphone')).toBeDefined();
    });

    it('un compte simple voit la porte et ne peut que la verrouiller', async () => {
        await open({ canOpen: false, phone: null, isLocked: false });
        expect([...page.querySelectorAll('main button')].map(b => b.textContent!.trim())).toEqual(['Verrouiller']);
        expect(text('.hint')).toContain('administrateur');
        expect(page.querySelector('main select')).toBeNull();
        expect(text('section[aria-labelledby=auto] p')).toBe('Après chaque ouverture : 5 min.');
    });

    it('serrure ou API muette : le dit, bloque les gestes, et se remet seule', async () => {
        await open({ isLocked: null, isOnline: false, request: DEMANDE });
        expect([text('.status'), text('.offline'), isActive('Verrouiller'), isActive('Confirmer')])
            .toEqual(['État inconnu', 'La serrure ne répond pas.', false, false]);
        await wait(2000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait();
        expect(text('[role=alert]')).toContain("L'API ne répond pas");
        await wait(2000);
        await reply(URL, FERMEE);
        expect([text('[role=alert]'), isActive('Verrouiller')]).toEqual([null, true]);
    });

    it('dans Lumos, la demande d’ouverture mène à la page Porte ; verrouiller à la voix ne nomme personne', async () => {
        router.navigateByUrl('/lumos');
        await wait(10);
        api.expectOne(LUMOS).flush({ lumos: [] });
        await reply(VOIX, { isInstalled: true, phrases: ['a'], learned: 1, voices: 1 });
        await speak(ORDRE);
        expect(page.querySelector('app-parler a[href="/porte"]')!.textContent).toBe("Confirmer l'ouverture");
        await speak({ text: 'Ferme la porte', person: null, done: 'Porte verrouillée.', missed: [], isDoorLocked: true, needsPhone: false });
        expect(text('app-parler .heard')).toBe('« Ferme la porte ». Porte verrouillée.');
        expect(page.querySelector('app-parler a[href="/porte"]')).toBeNull();
        api.match(LUMOS);
    });
});

describe('TelephoneService', () => {
    const bytes = (...values: number[]) => new Uint8Array(values).buffer;
    const credentials = { create: vi.fn(), get: vi.fn() };
    const service = new TelephoneService();

    beforeEach(() => {
        credentials.create.mockReset();
        credentials.get.mockReset();
        vi.stubGlobal('PublicKeyCredential', class { });
        Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        delete (navigator as { credentials?: unknown }).credentials;
    });

    it('exige que le téléphone vérifie la personne, et rend tout en base64url', async () => {
        const common = { clientDataJSON: bytes(251, 255), authenticatorData: bytes(1) };
        credentials.get.mockResolvedValue({ id: 'cle', response: { ...common, signature: bytes(2) } });
        expect(await service.sign('-_8', 'AQ')).toEqual({ id: 'cle', clientDataJSON: '-_8', authenticatorData: 'AQ', signature: 'Ag' });
        const asked = credentials.get.mock.calls[0][0].publicKey;
        expect([asked.userVerification, [...asked.challenge], [...asked.allowCredentials[0].id]]).toEqual(['required', [251, 255], [1]]);

        credentials.create.mockResolvedValue({ id: 'cle', response: { ...common, getAuthenticatorData: () => bytes(1), getPublicKey: () => bytes(3) } });
        expect((await service.create({ challenge: 'AQ', user: { id: 'u', name: 'Léa' } })).publicKey).toBe('Aw');
        expect(credentials.create.mock.calls[0][0].publicKey.authenticatorSelection.userVerification).toBe('required');
        expect(toBase64Url(fromBase64Url('-_8').buffer)).toBe('-_8');
    });

    it('annulé, sans clé lisible ou hors HTTPS : un refus qui se lit', async () => {
        credentials.get.mockRejectedValue(new DOMException('x', 'NotAllowedError'));
        await expect(service.sign('AQ', 'AQ')).rejects.toThrow(/Rien n'a été confirmé/);
        credentials.create.mockResolvedValue({ id: 'cle', response: {} });
        await expect(service.create({ challenge: 'AQ', user: { id: 'u', name: 'L' } })).rejects.toBeInstanceOf(Refusal);
        vi.stubGlobal('PublicKeyCredential', undefined);
        await expect(service.sign('AQ', 'AQ')).rejects.toThrow(/HTTPS/);
    });
});
