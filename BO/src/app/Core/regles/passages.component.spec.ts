import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Passages } from '../../Models/alerte.model';
import { AlerteService } from '../../Services/alerte.service';
import { PassagesComponent } from './passages.component';

const URL = 'api/v1/alertes/passages/demo/chambre';
const CHAMBRE = { card: 'demo', id: 'chambre' };

// Les pièces où prévenir pendant une absence, avec le vrai service ; l'API est simulée.
describe('Prévenir pendant une absence', () => {
    let fixture: ComponentFixture<PassagesComponent>;
    let page: HTMLElement;
    let api: HttpTestingController;
    let service: AlerteService;

    const summary = () => page.querySelector('summary span')?.textContent;
    const boxes = () => [...page.querySelectorAll<HTMLInputElement>('input')];

    function know(passages: Passages) {
        service.state.set({ alertes: [], seuils: [], prises: { hours: 6 }, passages });
        fixture.detectChanges();
    }
    function toggle(index: number) {
        boxes()[index].click();
        fixture.detectChanges();
    }

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AlerteService, useClass: AlerteService }] });
        api = TestBed.inject(HttpTestingController);
        service = TestBed.inject(AlerteService);
        fixture = TestBed.createComponent(PassagesComponent);
        fixture.componentRef.setInput('rooms', [{ key: 'demo/salon', name: 'Salon' }, { key: 'demo/chambre', name: 'Chambre' }]);
        fixture.detectChanges();
        page = fixture.nativeElement;
    });

    afterEach(() => api.verify());

    it('rien tant que les réglages ne sont pas lus, puis les pièces choisies', () => {
        expect(page.querySelector('details')).toBeNull();
        know({ ignored: [] });
        expect(summary()).toBe('toutes les pièces');
        expect(boxes().map(({ checked }) => checked)).toEqual([true, true]);
        know({ ignored: [CHAMBRE] });
        expect(summary()).toBe('sauf Chambre');
        expect(boxes().map(({ checked }) => checked)).toEqual([true, false]);
        know({ ignored: [CHAMBRE, { card: 'demo', id: 'salon' }] });
        expect(summary()).toBe('aucune pièce');
    });

    it('décocher une pièce puis la recocher ; un refus se lit, et la case dit ce qui est vraiment réglé', () => {
        know({ ignored: [] });
        toggle(1);
        const request = api.expectOne({ method: 'PUT', url: URL });
        expect(request.request.body).toEqual({ isWatched: false });
        expect(boxes().map(({ checked, disabled }) => [checked, disabled])).toEqual([[true, true], [true, true]]);
        request.flush({ ignored: [CHAMBRE] });
        know({ ignored: [CHAMBRE] });
        expect(boxes()[1].checked).toBe(false);
        expect(page.querySelector('[role=status]')!.textContent).toBe('Chambre : ne plus prévenir.');

        toggle(1);
        api.expectOne({ method: 'PUT', url: URL }).flush({ message: 'Capteur inconnu' }, { status: 404, statusText: 'Not Found' });
        fixture.detectChanges();
        expect(page.querySelector('[role=alert]')!.textContent).toBe('Capteur inconnu');
        expect(boxes()[1].checked).toBe(false);
        toggle(1);
        const again = api.expectOne({ method: 'PUT', url: URL });
        expect(again.request.body).toEqual({ isWatched: true });
        again.flush({ ignored: [] });
        know({ ignored: [] });
        expect(page.querySelector('[role=status]')!.textContent).toBe('Chambre : prévenir.');
    });
});
