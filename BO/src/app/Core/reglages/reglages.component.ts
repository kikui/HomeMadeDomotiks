import { DatePipe, DOCUMENT, formatDate } from '@angular/common';
import { Component, DestroyRef, ElementRef, inject, LOCALE_ID, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { defer, map, switchMap } from 'rxjs';
import { Reglages } from '../../Models/reglages.model';
import { ReglagesService } from '../../Services/reglages.service';
import { Action, Refusal } from '../action';
import { hasChanges, Line, tellChanges } from './changements';

// Celle de l'API. Un vrai fichier fait quelques Ko.
const MAX_BYTES = 1024 * 1024;
// Des centaines d'écritures en base, au pire.
const RESTORE_TIMEOUT_MS = 30_000;

interface Pending {
    name: string;
    file: unknown;
    // null : le fichier ne le dit pas.
    savedAt: Date | null;
    lines: Line[];
    hasChanges: boolean;
}

function parse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        throw new Refusal("Ce fichier n'est pas un fichier de réglages de la maison");
    }
}

function dateOf(file: unknown): Date | null {
    const date = new Date((file as Partial<Reglages> | null)?.savedAt ?? NaN);
    return Number.isNaN(date.getTime()) ? null : date;
}

@Component({
    selector: 'app-reglages',
    imports: [DatePipe, MatButtonModule],
    templateUrl: './reglages.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './reglages.component.scss']
})
export class ReglagesComponent {

    private reglagesService = inject(ReglagesService);
    private document = inject(DOCUMENT);
    private locale = inject(LOCALE_ID);
    private host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly action = new Action(inject(DestroyRef), () => { });

    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly busy = this.action.busy;
    // Le fichier choisi, et ce qu'il changerait.
    readonly pending = signal<Pending | null>(null);
    // Les réglages d'avant le dernier fichier remis, tant que la page reste ouverte.
    readonly previous = signal<Reglages | null>(null);

    save() {
        this.action.run(this.reglagesService.get(), reglages => {
            const name = `maison-reglages-${formatDate(reglages.savedAt, 'yyyy-MM-dd', this.locale)}.json`;
            this.download(name, JSON.stringify(reglages, null, 2));
            this.done.set(`Réglages enregistrés : ${name}`);
        });
    }

    choose(picker: HTMLInputElement) {
        const chosen = picker.files?.[0];
        // Sinon, choisir deux fois le même fichier ne dirait rien la seconde.
        picker.value = '';
        if (!chosen) return;
        const { name } = chosen;
        this.action.run(defer(() => {
            if (chosen.size > MAX_BYTES) throw new Refusal('Ce fichier est trop gros pour être un fichier de réglages');
            return chosen.text();
        }).pipe(
            map(parse),
            switchMap(file => this.reglagesService.look(file).pipe(map(changes => ({ file, changes }))))
        ), ({ file, changes }) => this.pending.set({
            name, file, savedAt: dateOf(file), lines: tellChanges(changes), hasChanges: hasChanges(changes)
        }));
    }

    close() {
        this.pending.set(null);
        this.action.clear();
    }

    restore() {
        const pending = this.pending();
        if (pending) this.send(pending.file, 'Réglages remis.', true);
    }

    undo() {
        this.send(this.previous(), "Les réglages d'avant sont revenus.", false);
    }

    private send(file: unknown, message: string, canUndo: boolean) {
        this.action.run(this.reglagesService.restore(file), ({ before }) => {
            this.pending.set(null);
            this.previous.set(canUndo ? before : null);
            this.done.set(message);
            // Le bouton touché est en bas de page, le résultat en haut.
            this.host.nativeElement.scrollIntoView?.();
        }, RESTORE_TIMEOUT_MS);
    }

    private download(name: string, text: string) {
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const link = this.document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        // Plus tard : certains navigateurs lisent l'adresse après le clic.
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
}
