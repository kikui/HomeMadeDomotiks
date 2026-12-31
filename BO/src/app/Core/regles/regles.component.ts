import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY, exhaustMap, forkJoin, fromEvent, map, merge, Observable, startWith, Subject, switchMap, timeout, timer } from 'rxjs';
import { Ambiance } from '../../Models/ambiance.model';
import { Capteur } from '../../Models/capteur.model';
import { Horaire } from '../../Models/horaire.model';
import { Lumos } from '../../Models/lumos.model';
import { Prise, RegleAir } from '../../Models/prise.model';
import { Prevu } from '../../Models/prevu.model';
import { Absence, Regle, ReglesRoom, Target } from '../../Models/regle.model';
import { Reveil } from '../../Models/reveil.model';
import { Soleil } from '../../Models/soleil.model';
import { AmbianceService } from '../../Services/ambiance.service';
import { CapteurService } from '../../Services/capteur.service';
import { HoraireService } from '../../Services/horaire.service';
import { LumosService } from '../../Services/lumos.service';
import { PriseService } from '../../Services/prise.service';
import { PrevuService } from '../../Services/prevu.service';
import { RegleService } from '../../Services/regle.service';
import { RetourService } from '../../Services/retour.service';
import { ReveilService } from '../../Services/reveil.service';
import { SoleilService } from '../../Services/soleil.service';
import { VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { durationText } from '../durees';
import { AirComponent } from './air.component';
import { airSummary, MEASURES } from './airs';
import { HoraireComponent } from './horaire.component';
import { daysText, horaireTitle } from './horaires';
import { MomentComponent } from './moment.component';
import { PassagesComponent } from './passages.component';
import { parseSun, rangeText, todayTime } from './moments';
import { groupPrevu, Skip } from './prevu';
import { PrevuComponent } from './prevu.component';
import { ReveilComponent } from './reveil.component';
import { dayList, dayText, startOf } from './reveils';

const REFRESH_MS = 5000;
// Le temps qu'une carte en ligne éteigne ses lampes et le confirme.
const SETTLE_MS = 2000;
const DELAYS = [1, 2, 5, 10, 15, 30, 60];
const PAUSES = [30, 60, 120, 180, 240, 360, 720, 1440].map(minutes => ({ minutes, text: durationText(minutes) }));
// Devant le nom d'une pièce, là où l'on choisit aussi une lampe : jamais dans un « carte/id ».
const ROOM = 'room:';
// Proposées en cochant : une lumière douce et chaude, pour la nuit.
const SOFT = { brightness: 10, color: '#ff8a3d' };
const EVENING = { from: '18:00', to: '08:00' };

interface Choice {
    key: string;
    name: string;
}

// Le formulaire : sensor est un « carte/id », target aussi ou « room:Salon », vides tant que rien n'est choisi.
interface Draft {
    // null : une nouvelle règle.
    id: string | null;
    sensor: string;
    target: string;
    // null : la règle n'y touche pas.
    brightness: number | null;
    color: string | null;
    offAfterMinutes: number | null;
    hasHours: boolean;
    from: string;
    to: string;
    isEnabled: boolean;
}

const keyOf = ({ card, id }: Target) => `${card}/${id}`;
const toTarget = (key: string): Target => {
    const [card, id] = key.split('/');
    return { card, id };
};

// Deux cartes peuvent écrire « Salon » et « salon ».
const isSameRoom = (a: string, b: string) => a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');

const dateText = (iso: string) => {
    const date = new Date(iso);
    return `${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} à ${date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};

// Deux cartes peuvent avoir chacune son « Plafonnier » : dire alors laquelle.
// Deux lampes du même nom : leur pièce les distingue, à défaut leur carte.
const toChoices = (all: (Target & { name: string; room?: string | null })[]): Choice[] => all.map(one => {
    const twins = all.filter(({ name }) => name === one.name);
    const place = one.room && twins.filter(({ room }) => room === one.room).length === 1 ? one.room : `carte ${one.card}`;
    return { key: keyOf(one), name: twins.length > 1 ? `${one.name} (${place})` : one.name };
});

@Component({
    selector: 'app-regles',
    imports: [AirComponent, HoraireComponent, MatButtonModule, MomentComponent, PassagesComponent, PrevuComponent, ReveilComponent, RouterLink],
    templateUrl: './regles.component.html',
    // Même liste et même formulaire que les ambiances.
    styleUrls: ['../ambiances/ambiances.component.scss', './regles.component.scss']
})
export class ReglesComponent {

    private regleService = inject(RegleService);
    private capteurService = inject(CapteurService);
    private horaireService = inject(HoraireService);
    private ambianceService = inject(AmbianceService);
    private lumosService = inject(LumosService);
    private reveilService = inject(ReveilService);
    private retourService = inject(RetourService);
    private prevuService = inject(PrevuService);
    private priseService = inject(PriseService);
    private soleilService = inject(SoleilService);
    private document = inject(DOCUMENT);
    private host = inject<ElementRef<HTMLElement>>(ElementRef);

    // Relire la page, dans tant de millisecondes.
    private readonly refresh = new Subject<number>();
    // Partagée avec le formulaire d'un horaire : un seul geste à la fois sur toute la page.
    readonly action = new Action(inject(DestroyRef), () => this.refresh.next(0));
    readonly done = this.action.done;
    readonly error = this.action.error;
    readonly busy = this.action.busy;

    readonly regles = signal<Regle[] | null>(null);
    // Celles à mettre en pause, ou qui le sont.
    readonly reglesRooms = signal<ReglesRoom[]>([]);
    readonly pauses = PAUSES;
    readonly horaires = signal<Horaire[]>([]);
    readonly ambiances = signal<Ambiance[]>([]);
    // Le formulaire d'un horaire, à la place de la page ; horaire null : un nouveau.
    readonly horaireForm = signal<{ horaire: Horaire | null } | null>(null);
    readonly reveils = signal<Reveil[]>([]);
    // De même pour un réveil.
    readonly reveilForm = signal<{ reveil: Reveil | null } | null>(null);
    // Les règles des prises : trop chaud, trop humide.
    readonly airs = signal<RegleAir[]>([]);
    readonly airForm = signal<{ regle: RegleAir | null } | null>(null);
    readonly capteurs = signal<Capteur[]>([]);
    readonly prises = signal<Prise[]>([]);
    private readonly plugs = computed(() => this.prises().map(prise => ({ key: keyOf(prise), name: prise.name })));
    readonly soleil = signal<Soleil | null>(null);
    readonly prevu = signal<Prevu | null>(null);
    readonly evening = EVENING;
    readonly soft = SOFT;
    readonly absence = signal<Absence | null>(null);
    // Seules les pièces qui détectent une présence peuvent déclencher une règle.
    readonly rooms = signal<Choice[]>([]);
    readonly lamps = signal<Choice[]>([]);
    private readonly allLamps = signal<Lumos[]>([]);
    // Les pièces où les cartes annoncent des lampes.
    readonly lampRooms = signal<string[]>([]);
    readonly failed = signal(false);
    readonly draft = signal<Draft | null>(null);
    readonly confirmingRemoval = signal(false);

    readonly prevuDays = computed(() => {
        const [prevu, lamps, plugs, ambiances] = [this.prevu(), this.lamps(), this.plugs(), this.ambiances()];
        return prevu ? groupPrevu(prevu, {
            lamp: lamp => this.nameOf(lamps, keyOf(lamp)),
            plug: plug => this.nameOf(plugs, keyOf(plug)),
            ambiance: id => ambiances.find(ambiance => ambiance.id === id)?.name ?? 'Ambiance supprimée'
        }) : [];
    });

    // Les choix du formulaire, avec ce que la règle prévoit déjà : une carte débranchée ne la change pas.
    readonly roomChoices = computed(() => this.withCurrent(this.rooms(), this.draft()?.sensor));
    readonly lampChoices = computed(() => {
        const target = this.draft()?.target;
        return this.withCurrent(this.lamps(), target?.startsWith(ROOM) ? '' : target);
    });
    readonly lampRoomChoices = computed(() => {
        const target = this.draft()?.target ?? '';
        const keys = this.lampRooms().map(room => ROOM + room);
        return (target.startsWith(ROOM) && !keys.includes(target) ? [...keys, target] : keys)
            .map(key => ({ key, name: `Toute la pièce : ${key.slice(ROOM.length)}` }));
    });
    // Les lampes choisies que les cartes annoncent.
    private readonly targeted = computed(() => {
        const target = this.draft()?.target ?? '';
        return this.allLamps().filter(lamp => target.startsWith(ROOM)
            ? lamp.room !== null && isSameRoom(lamp.room, target.slice(ROOM.length)) : keyOf(lamp) === target);
    });
    // Un réglage déjà choisi reste montré, même si aucune lampe annoncée ne l'a : la bande peut être débranchée.
    readonly canDim = computed(() => typeof this.draft()?.brightness === 'number' || this.targeted().some(lamp => lamp.brightness !== null));
    readonly canColor = computed(() => typeof this.draft()?.color === 'string' || this.targeted().some(lamp => lamp.color !== null));
    readonly notDimmed = computed(() => this.targeted().filter(lamp => lamp.brightness === null).map(({ name }) => name).join(', '));
    readonly notColored = computed(() => this.targeted().filter(lamp => lamp.color === null).map(({ name }) => name).join(', '));
    readonly reveilLamps = computed(() => {
        const reveil = this.reveilForm()?.reveil;
        return this.withCurrent(toChoices(this.allLamps().filter(lamp => lamp.brightness !== null)), reveil ? keyOf(reveil.lamp) : '');
    });
    readonly delays = computed(() => {
        const current = this.draft()?.offAfterMinutes;
        return current && !DELAYS.includes(current) ? [...DELAYS, current].sort((a, b) => a - b) : DELAYS;
    });
    readonly canSave = computed(() => {
        const draft = this.draft();
        return !!draft && !!draft.sensor && !!draft.target && !this.busy()
            && (!draft.hasHours || (!!draft.from && !!draft.to && draft.from !== draft.to));
    });

    constructor() {
        // Relue sans arrêt, sauf page cachée : le départ éteint les lampes l'une après l'autre. Après un geste, la lecture
        // en cours est abandonnée : elle montrerait l'ancien état.
        merge(fromEvent(this.document, 'visibilitychange').pipe(map(() => 0)), this.refresh, inject(VoixService).ordered.pipe(map(() => SETTLE_MS))).pipe(
            startWith(0),
            switchMap(delay => this.document.hidden ? EMPTY : timer(delay, REFRESH_MS).pipe(exhaustMap(() => forkJoin({
                rules: this.regleService.read(),
                horaires: this.horaireService.getAll(),
                reveils: this.reveilService.getAll(),
                ambiances: this.ambianceService.getAll(),
                absence: this.regleService.getAbsence(),
                capteurs: this.capteurService.getAll(),
                lights: this.lumosService.read(),
                soleil: this.soleilService.get(),
                prevu: this.prevuService.get()
            }).pipe(
                timeout(TIMEOUT_MS),
                catchError(() => {
                    this.failed.set(true);
                    return EMPTY;
                })
            )))),
            takeUntilDestroyed()
        ).subscribe(({ rules, horaires, reveils, ambiances, absence, capteurs, lights: { lumos: lamps, prises = [] }, soleil, prevu }) => {
            this.regles.set(rules.regles);
            this.reglesRooms.set(rules.rooms);
            this.airs.set(rules.air ?? []);
            this.capteurs.set(capteurs);
            this.prises.set(prises);
            this.horaires.set(horaires);
            this.reveils.set(reveils);
            this.ambiances.set(ambiances);
            this.absence.set(absence);
            this.soleil.set(soleil);
            this.prevu.set(prevu);
            this.rooms.set(toChoices(capteurs.filter(({ measures }) => measures.presence !== undefined)
                .map(({ card, id, room }) => ({ card, id, name: room }))));
            this.allLamps.set(lamps);
            this.lamps.set(toChoices(lamps));
            this.lampRooms.set(lamps.map(({ room }) => room).filter(room => room !== null)
                .filter((room, i, all) => all.findIndex(other => isSameRoom(other, room)) === i)
                .sort((a, b) => a.localeCompare(b, 'fr')));
            this.failed.set(false);
        });
    }

    setAbsence(changes: Partial<Pick<Absence, 'isActive' | 'simulates' | 'cleans'>>) {
        const absence = this.absence();
        if (!absence) return;
        const { isActive, simulates, cleans } = { ...absence, ...changes };
        this.action.run(this.regleService.setAbsence({ isActive, simulates, cleans }), saved => {
            // Les lampes s'éteignent en ce moment même : ne nommer que celles qui le seraient encore à la relecture.
            this.absence.set({ ...saved, stillOn: [] });
            if (saved.isActive !== absence.isActive) {
                this.done.set(saved.isActive ? 'Mode absence activé.' : 'Mode absence arrêté, les règles, les horaires et les réveils reprennent.');
                this.retourService.reload();
            }
            this.refresh.next(SETTLE_MS);
        });
    }

    pause({ room }: ReglesRoom, minutes: number | null) {
        this.action.run(this.regleService.setPause(room, minutes), rooms => {
            this.reglesRooms.set(rooms);
            this.done.set(minutes === null ? `Les règles reprennent : ${room}.` : `Règles en pause pendant ${durationText(minutes)} : ${room}.`);
            this.refresh.next(0);
        });
    }

    choosePause(room: ReglesRoom, list: HTMLSelectElement) {
        if (list.value !== '') this.pause(room, Number(list.value));
        // La première ligne dit ce qui est en cours.
        list.value = '';
    }

    pauseStatus({ minutesLeft }: ReglesRoom): string {
        return minutesLeft === null ? 'Mettre en pause…' : `En pause encore ${durationText(minutesLeft)}`;
    }

    // Une règle a deux pièces au plus, celle où l'on entre et celle qu'elle allume : la pause la plus longue compte.
    pauseOf({ id }: Regle | RegleAir): string {
        const left = this.reglesRooms().filter(({ regles }) => regles.includes(id)).map(({ minutesLeft }) => minutesLeft ?? 0);
        const longest = Math.max(0, ...left);
        return longest > 0 ? durationText(longest) : '';
    }

    since({ since }: Absence): string {
        return since ? dateText(since) : '';
    }

    stillOn({ stillOn }: Absence): string {
        return stillOn.map(({ name }) => name).join(', ');
    }

    title({ sensor, lamp, room }: Regle): string {
        const entered = this.nameOf(this.rooms(), keyOf(sensor));
        if (lamp) return `${entered} → ${this.nameOf(this.lamps(), keyOf(lamp))}`;
        return `${entered} → toute la pièce` + (isSameRoom(entered, room!) ? '' : ` (${room})`);
    }

    summary({ room, brightness, color, offAfterMinutes, from, to }: Regle): string {
        const light = (brightness === null ? '' : ` à ${brightness} %`) + (color === null ? '' : `${brightness === null ? '' : ','} dans la couleur choisie`);
        const hours = from && to ? `, ${rangeText(from, to)}${this.todayRange(from, to)}. ` : '. ';
        if (room !== null) {
            return "Quelqu'un entre : toutes les lampes s'allument" + light + hours + (offAfterMinutes
                ? `Elles s'éteignent ${offAfterMinutes} min après le départ, sauf celles déjà allumées avant.`
                : "Elles ne s'éteignent pas seules.");
        }
        return "Quelqu'un entre : la lampe s'allume" + light + hours + (offAfterMinutes ? `Elle s'éteint ${offAfterMinutes} min après le départ.` : "Elle ne s'éteint pas seule.");
    }

    airTitle({ sensor, plug, measure }: RegleAir): string {
        const rooms = this.capteurs().map(({ card, id, room }) => ({ key: keyOf({ card, id }), name: room }));
        return `${this.nameOf(rooms, keyOf(sensor))} : ${MEASURES[measure].label} → ${this.nameOf(this.plugs(), keyOf(plug))}`;
    }

    readonly airSummary = airSummary;

    enableAir({ id, ...rest }: RegleAir, isEnabled: boolean) {
        this.action.run(this.priseService.saveRule(id, { ...rest, isEnabled }), saved => {
            this.airs.update(airs => airs.map(air => air.id === id ? saved : air));
            this.done.set(`« ${this.airTitle(saved)} » est ${isEnabled ? 'activée' : 'désactivée'}.`);
            this.refresh.next(0);
        });
    }

    openAir(regle: RegleAir | null) {
        this.action.clear();
        this.airForm.set({ regle });
        this.host.nativeElement.scrollIntoView?.();
    }

    // done : comme pour un horaire.
    closeAir(done = '') {
        this.airForm.set(null);
        this.error.set('');
        if (!done) return;
        this.done.set(done);
        this.refresh.next(0);
    }

    // Suit le soleil, alors que le serveur ne sait plus où est la maison : ne se déclenche pas.
    lostSun(...times: (string | null)[]): boolean {
        const soleil = this.soleil();
        return !!soleil && times.some(time => time && !todayTime(time, soleil));
    }

    // « (17:36 à 08:38 aujourd'hui) », seulement si le soleil en décide.
    private todayRange(from: string, to: string): string {
        const [start, end] = [from, to].map(time => todayTime(time, this.soleil()));
        return start && end && (parseSun(from) || parseSun(to)) ? ` (aujourd'hui, de ${start} à ${end})` : '';
    }

    enable(regle: Regle, isEnabled: boolean) {
        const { id, ...rest } = regle;
        this.action.run(this.regleService.save(id, { ...rest, isEnabled }), saved => {
            this.regles.update(regles => regles && regles.map(r => r.id === id ? saved : r));
            this.done.set(`« ${this.title(saved)} » est ${isEnabled ? 'activée' : 'désactivée'}.`);
            this.refresh.next(0);
        });
    }

    // « Pas de Bonne nuit ce soir » : un seul jour, et pas les suivants.
    toggleSkip({ kind, id, on, isSkipped, name }: Skip) {
        const request: Observable<unknown> = (kind === 'horaire' ? this.horaireService : this.reveilService).setSkipped(id, on, !isSkipped);
        this.action.run(request, () => {
            this.done.set(`${isSkipped ? 'Rétabli' : 'Sauté'} : ${name}.`);
            this.refresh.next(0);
        });
    }

    horaireSkipped({ skipped }: Horaire): string {
        return `Pas de lancement ${dayList(skipped)}.`;
    }

    horaireTitle(horaire: Horaire): string {
        return horaireTitle(horaire, this.ambiances());
    }

    horaireSummary({ action, time, days, last }: Horaire): string {
        // Un robot qui a un problème n'est pas parti ; une ambiance, elle, est souvent partie en partie.
        const lastTime = action === 'robot' && last?.problem ? 'Dernier essai' : 'Dernier lancement';
        const today = parseSun(time) && todayTime(time, this.soleil());
        return `${daysText(days)}.` + (today ? ` Aujourd'hui, ce serait à ${today}.` : '') + (last ? ` ${lastTime} : ${dateText(last.at)}.` : '');
    }

    enableHoraire({ id, action, ambiance, time, days }: Horaire, isEnabled: boolean) {
        this.action.run(this.horaireService.save(id, { action, ambiance, time, days, isEnabled }), saved => {
            this.horaires.update(horaires => horaires.map(h => h.id === id ? saved : h));
            this.done.set(`« ${this.horaireTitle(saved)} » est ${isEnabled ? 'activé' : 'désactivé'}.`);
            this.refresh.next(0);
        });
    }

    openHoraire(horaire: Horaire | null) {
        this.action.clear();
        this.horaireForm.set({ horaire });
        this.host.nativeElement.scrollIntoView?.();
    }

    // done : ce qui vient d'être fait ; sans lui, le formulaire est annulé.
    closeHoraire(done = '') {
        this.horaireForm.set(null);
        this.error.set('');
        if (!done) return;
        this.done.set(done);
        this.refresh.next(0);
    }

    reveilTitle({ lamp, time }: Reveil): string {
        return `${this.nameOf(this.lamps(), keyOf(lamp))} à ${time}`;
    }

    reveilSummary({ brightness, minutes, time, days, date, isRising, last }: Reveil): string {
        const what = `${date ? `Une seule fois, ${dayText(date)}` : daysText(days)}, de ${startOf({ time, minutes })} à ${time}, jusqu'à ${brightness} %.`;
        if (isRising) return `${what} La lumière monte en ce moment.`;
        return what + (last && !last.problem ? ` Dernier réveil : ${dateText(last.at)}.` + (last.note ? ` ${last.note}.` : '') : '');
    }

    enableReveil({ id, lamp, brightness, minutes, time, days }: Reveil, isEnabled: boolean) {
        this.action.run(this.reveilService.save(id, { lamp, brightness, minutes, time, days, isEnabled }), saved => {
            this.reveils.update(reveils => reveils.map(r => r.id === id ? saved : r));
            this.done.set(`« ${this.reveilTitle(saved)} » est ${isEnabled ? 'activé' : 'désactivé'}.`);
            this.refresh.next(0);
        });
    }

    // « Pas de réveil jeudi 31 janvier. », ou rien.
    skippedText({ skipped }: Reveil): string {
        return skipped.length > 0 ? `Pas de réveil ${dayList(skipped)}.` : '';
    }

    restoreReveil({ id, lamp, brightness, minutes, time, days, isEnabled }: Reveil) {
        this.action.run(this.reveilService.save(id, { lamp, brightness, minutes, time, days, isEnabled, skipped: [] }), saved => {
            this.reveils.update(reveils => reveils.map(r => r.id === id ? saved : r));
            this.done.set(`« ${this.reveilTitle(saved)} » ne saute plus aucun jour.`);
            this.refresh.next(0);
        });
    }

    removeReveil(reveil: Reveil) {
        this.action.run(this.reveilService.remove(reveil.id), () => {
            this.reveils.update(reveils => reveils.filter(r => r.id !== reveil.id));
            this.done.set(`« ${this.reveilTitle(reveil)} » est supprimé.`);
            this.refresh.next(0);
        });
    }

    openReveil(reveil: Reveil | null) {
        this.action.clear();
        this.reveilForm.set({ reveil });
        this.host.nativeElement.scrollIntoView?.();
    }

    // done : comme pour un horaire.
    closeReveil(done = '') {
        this.reveilForm.set(null);
        this.error.set('');
        if (!done) return;
        this.done.set(done);
        this.refresh.next(0);
    }

    create() {
        this.open({
            id: null, sensor: this.rooms().at(0)?.key ?? '', target: this.lamps().at(0)?.key ?? '',
            brightness: null, color: null,
            offAfterMinutes: 5, hasHours: false, ...EVENING, isEnabled: true
        });
    }

    edit({ id, sensor, lamp, room, brightness, color, offAfterMinutes, from, to, isEnabled }: Regle) {
        this.open({
            id, sensor: keyOf(sensor), brightness, color, offAfterMinutes, isEnabled,
            target: lamp ? keyOf(lamp) : ROOM + (this.lampRooms().find(known => isSameRoom(known, room!)) ?? room),
            hasHours: from !== null, from: from ?? EVENING.from, to: to ?? EVENING.to
        });
    }

    close() {
        this.draft.set(null);
        this.error.set('');
    }

    change(changes: Partial<Draft>) {
        this.draft.update(draft => draft && { ...draft, ...changes });
    }

    save() {
        const draft = this.draft();
        if (!draft || !this.canSave()) return;
        const { id, sensor, target, brightness, color, offAfterMinutes, hasHours, from, to, isEnabled } = draft;
        this.action.run(this.regleService.save(id, {
            sensor: toTarget(sensor), brightness, color, offAfterMinutes, isEnabled,
            ...(target.startsWith(ROOM) ? { lamp: null, room: target.slice(ROOM.length) } : { lamp: toTarget(target), room: null }),
            from: hasHours ? from : null, to: hasHours ? to : null
        }), saved => {
            this.close();
            this.done.set(`« ${this.title(saved)} » est enregistrée.`);
            this.refresh.next(0);
        });
    }

    remove() {
        const draft = this.draft();
        if (!draft?.id) return;
        this.action.run(this.regleService.remove(draft.id), () => {
            this.close();
            this.done.set('Règle supprimée.');
            this.refresh.next(0);
        });
    }

    private open(draft: Draft) {
        this.action.clear();
        this.confirmingRemoval.set(false);
        this.draft.set(draft);
        // Le formulaire remplace la liste : revenir en haut de la page, où il commence.
        this.host.nativeElement.scrollIntoView?.();
    }

    private withCurrent(choices: Choice[], key = ''): Choice[] {
        return !key || choices.some(choice => choice.key === key) ? choices : [...choices, { key, name: this.nameOf(choices, key) }];
    }

    // Le nom donné par la carte ; à défaut (carte débranchée), les identifiants.
    private nameOf(choices: Choice[], key: string): string {
        const { card, id } = toTarget(key);
        return choices.find(choice => choice.key === key)?.name ?? `${id} (carte ${card})`;
    }
}
