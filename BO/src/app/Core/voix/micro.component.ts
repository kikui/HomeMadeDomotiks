import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MicroService, Recording } from '../../Services/micro.service';
import { ParoleService } from '../../Services/parole.service';

// L'API refuse plus de 10 secondes.
const MAX_MS = 8000;

// Un bouton : toucher, parler, toucher. S'arrête seul au bout de 8 secondes.
@Component({
    selector: 'app-micro',
    imports: [MatButtonModule],
    template: `
        <button matButton="filled" type="button" disabledInteractive [class.live]="state() === 'recording'"
            [disabled]="isWaiting()" (click)="toggle()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            {{ text() }}
        </button>
    `,
    styleUrl: './micro.component.scss'
})
export class MicroComponent {

    private micro = inject(MicroService);
    private parole = inject(ParoleService);

    readonly label = input.required<string>();
    // Ce qui a été dit part à l'API : rien d'autre à dire en attendant.
    readonly busy = input(false);
    readonly begin = output<void>();
    readonly said = output<Blob>();
    // Micro refusé, absent, ou rien entendu : le message, à montrer par la page.
    readonly failed = output<string>();

    readonly state = signal<'idle' | 'starting' | 'recording' | 'stopping'>('idle');
    readonly isWaiting = computed(() => this.busy() || this.state() === 'starting' || this.state() === 'stopping');
    readonly text = computed(() => {
        if (this.state() === 'recording') return "J'ai fini";
        return this.isWaiting() ? 'Un instant…' : this.label();
    });

    private recording: Recording | null = null;
    private limit?: ReturnType<typeof setTimeout>;
    private isGone = false;

    constructor() {
        // Bouton retiré : le micro ne reste jamais ouvert.
        inject(DestroyRef).onDestroy(() => {
            this.isGone = true;
            clearTimeout(this.limit);
            this.recording?.cancel();
            this.parole.release(this);
        });
    }

    async toggle() {
        if (this.isWaiting()) return;
        try {
            await (this.state() === 'recording' ? this.stop() : this.start());
        } catch (err) {
            if (this.isGone) return;
            this.state.set('idle');
            // Avant de prévenir la page : ce message aussi se lit.
            this.parole.release(this);
            this.failed.emit((err as Error).message);
        }
    }

    private async start() {
        this.parole.listen(this);
        this.begin.emit();
        this.state.set('starting');
        const recording = await this.micro.start();
        // La demande d'autorisation a pu durer plus longtemps que la page.
        if (this.isGone) return recording.cancel();
        this.recording = recording;
        this.state.set('recording');
        this.limit = setTimeout(() => this.toggle(), MAX_MS);
    }

    private async stop() {
        clearTimeout(this.limit);
        const recording = this.recording!;
        this.recording = null;
        this.state.set('stopping');
        const wav = await recording.stop();
        if (this.isGone) return;
        this.state.set('idle');
        this.parole.release(this);
        this.said.emit(wav);
    }
}
