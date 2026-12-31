import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { fakeToken } from '../../../testing/fake-token';
import { withExtremes } from '../../../testing/extremes';
import { AppComponent } from '../../app.component';
import { routes } from '../../app.routes';
import { authInterceptor } from '../../auth.interceptor';
import { Capteur, DropTime, HistoryPoint, PlugRuns, RoomHistory } from '../../Models/capteur.model';

const URL = 'api/v1/capteurs';
const SALON: Capteur = {
    card: 'demo', id: 'salon', room: 'Salon', measures: { presence: true, temperature: 20.4, humidity: 45 }, presenceAt: null, isOnline: true
};
const CAVE: Capteur = { ...SALON, id: 'cave', room: 'Cave', measures: { temperature: 12, humidity: null } };

// La page dans l'application, avec ses vraies routes ; l'API et l'horloge sont simulées.
describe('Page Capteurs', () => {
    let fixture: ComponentFixture<AppComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;

    const text = (selector: string) => [...page.querySelectorAll(selector)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());
    const button = (label: string) => [...page.querySelectorAll<HTMLButtonElement>('main button')].find(b => b.textContent!.includes(label))!;
    const historyUrl = (id = 'salon', period = 'day') => `${URL}/demo/${id}/history?period=${period}`;

    async function wait(ms: number) {
        await vi.advanceTimersByTimeAsync(ms);
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(0);
        fixture.detectChanges();
    }

    async function answer(...capteurs: Capteur[]) {
        api.expectOne(URL).flush({ capteurs });
        await wait(1);
    }

    function history(points: Partial<HistoryPoint>[] = [{}, { temperature: 22, presence: true }], stepMinutes = 5, plugs: PlugRuns[] = [], drops: DropTime[] = []): RoomHistory {
        const step = stepMinutes * 60_000;
        const to = Date.now();
        return withExtremes({
            from: new Date(to - 288 * step).toISOString(), to: new Date(to).toISOString(), stepMinutes, plugs, drops,
            points: points.map((point, i) => ({
                at: new Date(to - (points.length - i) * step).toISOString(), temperature: 20, humidity: 45, presence: false, ...point
            }))
        });
    }

    async function setHidden(hidden: boolean) {
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
        document.dispatchEvent(new Event('visibilitychange'));
        await wait(1);
    }

    beforeEach(async () => {
        vi.useFakeTimers();
        sessionStorage.clear();
        localStorage.clear();
        sessionStorage.setItem('token', fakeToken({ expiresAt: Date.now() + 3_600_000 }));
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter(routes)
            ]
        });
        api = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AppComponent);
        page = fixture.nativeElement;
        TestBed.inject(Router).navigateByUrl('/capteurs');
        await wait(10);
    });

    afterEach(() => {
        fixture.destroy();
        vi.restoreAllMocks();
        vi.useRealTimers();
        api.verify();
    });

    it("montre les mesures de chaque pièce, et l'historique de la première", async () => {
        expect(page.textContent).toContain('Chargement');
        await answer(SALON, CAVE);
        expect(text('.name')).toEqual(['Salon', 'Cave']);
        expect(text('.temperature')).toEqual(['20,4 °C', '12,0 °C']);
        expect(text('.humidity')).toEqual(['45 % humidité', '— humidité']);
        expect(text('.status')).toEqual(["Quelqu'un"]);

        api.expectOne(historyUrl()).flush(history());
        await wait(0);
        expect(text('h2')).toEqual(['Historique : Salon', 'Alertes à voix haute']);
        expect(text('h3')).toEqual(['Température de 20,0 °C à 22,0 °C', 'Humidité de 45 % à 45 %', "Présence En vert : quelqu'un"]);
        expect(page.querySelectorAll('main path[d^=M][d*=L]').length).toBe(2);
        expect(page.querySelectorAll('.band.busy').length).toBe(1);
    });

    it("dit depuis quand il n'y a plus personne", async () => {
        const vide = { ...SALON.measures, presence: false };
        await answer(
            { ...SALON, measures: vide, presenceAt: new Date(Date.now() - 12 * 60_000).toISOString() },
            { ...SALON, id: 'b', measures: vide }, { ...SALON, id: 'c', measures: { presence: null } });
        expect(text('.status')).toEqual(['Personne depuis 12 min', 'Personne', 'Présence : le capteur ne répond pas']);
        api.expectOne(historyUrl());
    });

    it("change de pièce et de période : l'ancien historique disparaît et sa lecture est abandonnée", async () => {
        await answer(SALON, CAVE);
        api.expectOne(historyUrl()).flush(history());
        await wait(0);

        button('Cave').click();
        await wait(1);
        expect(button('Cave').getAttribute('aria-pressed')).toBe('true');
        expect(page.querySelector('app-courbe')).toBeNull();
        const abandoned = api.expectOne(historyUrl('cave'));

        button('7 jours').click();
        await wait(1);
        expect(abandoned.cancelled).toBe(true);
        api.expectOne(historyUrl('cave', 'week')).flush(history([{ humidity: null }], 30));
        await wait(0);
        // La cave n'a pas de capteur de présence, et celui d'humidité est en panne.
        expect(text('h3')).toEqual(['Température de 20,0 °C à 20,0 °C (courbe : moyennes de 30 min)', 'Humidité Aucune mesure']);
    });

    it('dit sous chaque courbe le plus bas, le plus haut et les trous de mesure', async () => {
        const facts = (label: string) => text(`ul[aria-label="Mesures : ${label}"] li`);
        await answer({ ...SALON, measures: { ...SALON.measures, temperature: null } });
        const day = history([{ temperature: null, humidity: 40 }, { temperature: null, humidity: 52, presence: true }]);
        day.extremes.humidity.gaps = [{ from: new Date(Date.now() - 7_200_000).toISOString(), to: new Date(Date.now() - 3_600_000).toISOString() }];
        api.expectOne(historyUrl()).flush(day);
        await wait(0);
        // Aucune température : le titre le dit déjà.
        expect(facts('Température')).toEqual([]);
        expect(facts('Humidité')).toEqual([
            expect.stringMatching(/^Le plus bas : 40 % à \d\d:\d\d$/), expect.stringMatching(/^Le plus haut : 52 % à \d\d:\d\d$/),
            expect.stringMatching(/^Sans mesure : 1 fois, 1 h, de \d\d:\d\d à \d\d:\d\d$/)
        ]);
        expect(facts('Présence')).toEqual(['Sans mesure : jamais']);
        expect(page.querySelectorAll('li.gap').length).toBe(1);

        // Sur une semaine, les vrais extrêmes, pas ceux des moyennes que montre la courbe.
        button('7 jours').click();
        await wait(1);
        const week = history([{ humidity: 60 }], 30);
        week.extremes.humidity.max = { at: week.points[0].at, value: 83 };
        api.expectOne(historyUrl('salon', 'week')).flush(week);
        await wait(0);
        expect(facts('Humidité')[1]).toMatch(/^Le plus haut : 83 %, \S+ \d\d:\d\d$/);
        expect(text('h3')[1]).toBe('Humidité de 60 % à 83 % (courbe : moyennes de 30 min)');
    });

    it("le même point se lit sur toutes les courbes, à la souris", async () => {
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history());
        await wait(0);
        const plot = page.querySelector('.plot')!;
        vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 288 } as DOMRect);
        const move = (type: string, clientX: number) => plot.dispatchEvent(Object.assign(new MouseEvent(type, { clientX }), { pointerType: 'mouse' }));
        move('pointermove', 288);
        await wait(0);
        expect(text('.readout').map(t => t.split(' · ')[0])).toEqual(['22,0 °C', '45 %', "Quelqu'un"]);
        expect(page.querySelectorAll('.cursor').length).toBe(3);
        move('pointerleave', 300);
        await wait(0);
        expect(page.querySelector('.cursor')).toBeNull();
    });

    it('donne les chiffres en tableau, les plus récents en premier', async () => {
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history());
        await wait(0);
        expect(text('tbody tr')).toEqual([]);
        const details = page.querySelector('details')!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
        await wait(0);
        expect(text('thead th')).toEqual(['Heure', 'Température', 'Humidité', 'Présence']);
        expect(text('tbody td')).toEqual(['22,0 °C', '45 %', "Quelqu'un", '20,0 °C', '45 %', 'Personne']);
    });

    it('montre sous les courbes quand les prises de la pièce ont tourné, et ce que la mesure est devenue', async () => {
        const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history(
            [{ humidity: 60 }, { humidity: 78 }, { humidity: 70 }, { humidity: 61 }, { humidity: 60 }], 5,
            [{ card: 'demo', id: 'sec', name: 'Déshumidificateur', runs: [{ from: ago(20), to: ago(5), isNow: false }] },
                { card: 'demo', id: 'vent', name: 'Ventilateur', runs: [] }]));
        await wait(0);
        // Une bande par courbe, pas sur la présence, et seulement pour la prise qui a tourné.
        expect(text('.plug')).toEqual(['Déshumidificateur', 'Déshumidificateur']);
        const run = page.querySelector<HTMLElement>('.run')!;
        expect(parseFloat(run.style.left)).toBeCloseTo(100 - 20 / 14.4, 1);
        expect(parseFloat(run.style.width)).toBeCloseTo(15 / 14.4, 1);
        const lists = text('ul[aria-label^=Prises] li');
        expect(lists.length).toBe(4);
        expect(lists[0]).toMatch(/^Déshumidificateur en marche : 1 fois, 15 min, de .* ; température de 20,0 °C à 20,0 °C pendant ce temps$/);
        expect(lists[1]).toBe('Ventilateur en marche : jamais');
        expect(lists[2]).toMatch(/; humidité de 78 % à 61 % pendant ce temps$/);

        const plot = page.querySelector('.plot')!;
        vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 288 } as DOMRect);
        plot.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX: 285.5 }), { pointerType: 'mouse' }));
        await wait(0);
        expect(text('.readout').map(t => t.endsWith('Déshumidificateur en marche'))).toEqual([true, true, false]);

        const details = page.querySelector('details')!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
        await wait(0);
        expect(text('thead th')).toEqual(['Heure', 'Température', 'Humidité', 'Présence', 'Déshumidificateur']);
        expect(text('tbody td:last-child').filter(Boolean).length).toBeGreaterThanOrEqual(3);
    });

    it('montre sur la courbe de température les moments où une fenêtre a semblé ouverte, de la chute à la remontée', async () => {
        const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history(
            [{ temperature: 20 }, { temperature: 17.5 }, { temperature: 16 }, { temperature: 16.2 }, { temperature: 18 }, { temperature: 19.5 }], 5, [],
            [{ from: ago(720), to: ago(648), high: 21, low: 17, isNow: false }, { from: ago(26), to: ago(8), high: 20, low: 16, isNow: false }]));
        await wait(0);
        // Sur la température seulement : ni l'humidité ni la présence n'en disent rien.
        const bands = [...page.querySelectorAll<HTMLElement>('.window')];
        expect(bands.map(band => band.closest('app-courbe')!.querySelector('h3')!.textContent!.trim().startsWith('Température'))).toEqual([true, true]);
        expect(parseFloat(bands[0].style.left)).toBeCloseTo(50, 1);
        expect(parseFloat(bands[0].style.width)).toBeCloseTo(5, 1);
        expect(parseFloat(bands[1].style.left)).toBeCloseTo(100 - 26 / 14.4, 1);
        expect(parseFloat(bands[1].style.width)).toBeCloseTo(18 / 14.4, 1);
        // L'alerte est peut-être coupée aujourd'hui (seuils pas lus ici) : ce qui a été annoncé se dit quand même.
        expect(text('ul[aria-label^=Seuils] li')).toEqual([expect.stringMatching(
            /^Fenêtre peut-être ouverte : 2 fois, 1 h 30 en tout ; la dernière de \d\d:\d\d à \d\d:\d\d ; température tombée de 20,0 °C à 16,0 °C$/)]);
        expect(page.querySelectorAll('li.opened').length).toBe(1);

        // Le doigt dans la bande, puis après la remontée.
        const plot = page.querySelector('.plot')!;
        vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 288 } as DOMRect);
        const move = async (clientX: number) => {
            plot.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX }), { pointerType: 'mouse' }));
            await wait(0);
        };
        await move(284.5);
        expect(text('.readout')[0]).toMatch(/^16,0 °C · \d\d:\d\d · fenêtre peut-être ouverte$/);
        expect(text('.readout').slice(1).some(readout => readout.includes('fenêtre'))).toBe(false);
        await move(287.5);
        expect(text('.readout')[0]).toMatch(/^19,5 °C · \d\d:\d\d$/);

        const details = page.querySelector('details')!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
        await wait(0);
        expect(text('thead th')).toEqual(['Heure', 'Température', 'Humidité', 'Présence', 'Fenêtre']);
        // Les plus récents d'abord : seul le dernier point commence après la remontée.
        expect(text('tbody td:last-child')).toEqual(['', ...Array(5).fill('Peut-être ouverte')]);
    });

    it('sans fenêtre peut-être ouverte : ni bande, ni colonne, ni ligne tant que les seuils ne sont pas lus', async () => {
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history());
        await wait(0);
        expect(page.querySelectorAll('.window, .opened').length).toBe(0);
        expect(text('ul[aria-label^=Seuils] li')).toEqual([]);
        const details = page.querySelector('details')!;
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
        await wait(0);
        expect(text('thead th')).toEqual(['Heure', 'Température', 'Humidité', 'Présence']);
    });

    it('relit les mesures toutes les 5 s et l’historique chaque minute, sauf page cachée', async () => {
        await answer(SALON);
        api.expectOne(historyUrl()).flush(history());
        for (let i = 0; i < 12; i++) {
            await wait(5000);
            await answer({ ...SALON, measures: { temperature: 21 } });
        }
        expect(text('.temperature')).toEqual(['21,0 °C']);
        api.expectOne(historyUrl()).flush(history());

        await setHidden(true);
        await wait(120_000);
        api.expectNone(URL);
        await setHidden(false);
        await answer(SALON);
        api.expectOne(historyUrl());
    });

    it('panne : les dernières mesures restent, puis tout revient', async () => {
        await answer(SALON);
        api.expectOne(historyUrl()).error(new ProgressEvent('error'));
        await wait(0);
        expect(text('[role=alert]')[0]).toContain("L'historique n'a pas pu être lu");

        await wait(5000);
        api.expectOne(URL).error(new ProgressEvent('error'));
        await wait(0);
        expect(text('[role=alert]')).toEqual(["L'API ne répond pas. Nouvel essai toutes les 5 secondes."]);
        expect(text('.temperature')).toEqual(['20,4 °C']);

        await wait(5000);
        await answer({ ...SALON, isOnline: false });
        expect(text('.status')).toEqual(['Hors ligne : dernières mesures connues']);
        for (let i = 0; i < 10; i++) {
            await wait(5000);
            await answer(SALON);
        }
        api.expectOne(historyUrl()).flush(history());
        await wait(0);
        expect(text('[role=alert]')).toEqual([]);
    });

    it("sans capteur, le dit et ne demande pas d'historique", async () => {
        await answer();
        expect(text('.empty')[0]).toContain('Aucun capteur');
    });
});
