import { Component, computed, DestroyRef, inject, input } from '@angular/core';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';

// Les pièces où prévenir si quelqu'un passe pendant une absence, dans la case du mode absence.
@Component({
    selector: 'app-passages',
    templateUrl: './passages.component.html',
    styleUrl: '../capteurs/seuils.component.scss'
})
export class PassagesComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    // Les capteurs de présence : key est un « carte/id ».
    readonly rooms = input.required<{ key: string, name: string }[]>();
    // undefined : pas encore lu.
    readonly passages = this.alerteService.passages;
    readonly choices = computed(() => {
        const ignored = new Set(this.passages()?.ignored.map(({ card, id }) => `${card}/${id}`));
        return this.rooms().map(room => ({ ...room, isWatched: !ignored.has(room.key) }));
    });

    readonly summary = computed(() => {
        const names = this.choices().filter(({ isWatched }) => !isWatched).map(({ name }) => name);
        return names.length === 0 ? 'toutes les pièces' : names.length === this.choices().length ? 'aucune pièce' : `sauf ${names.join(', ')}`;
    });

    set({ key, name }: { key: string, name: string }, isWatched: boolean) {
        const [card, id] = key.split('/');
        this.action.run(this.alerteService.watchRoom({ card, id }, isWatched), () => {
            this.action.done.set(isWatched ? `${name} : prévenir.` : `${name} : ne plus prévenir.`);
            this.alerteService.reload();
        });
    }
}
