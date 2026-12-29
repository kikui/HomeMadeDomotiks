import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router } from '@angular/router';
import { version } from '../../../../package.json';
import { saveToken } from '../../Models/token.model';
import { AuthService } from '../../Services/auth.service';

@Component({
    selector: 'app-login',
    imports: [
        ReactiveFormsModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatIconModule, MatInputModule
    ],
    templateUrl: './login.component.html',
    styleUrl: './login.component.scss'
})
export class LoginComponent {

    private authService = inject(AuthService);
    private router = inject(Router);
    private route = inject(ActivatedRoute);

    readonly appVersion = version;
    readonly error = signal('');
    readonly hide = signal(true);

    readonly loginForm = inject(NonNullableFormBuilder).group({
        login: ['', Validators.required],
        password: ['', Validators.required],
        rememberMe: false
    });

    constructor() {
        const email = this.authService.getRememberedEmail();
        if (email) {
            this.loginForm.patchValue({ login: email, rememberMe: true });
        }
    }

    login() {
        this.error.set('');
        if (!this.loginForm.valid) return;

        const { login, password, rememberMe } = this.loginForm.getRawValue();
        if (rememberMe) {
            this.authService.rememberEmail(login);
        } else {
            this.authService.forgetEmail();
        }
        this.authService.login(login, password).subscribe({
            next: ({ token }) => {
                saveToken(token);
                this.router.navigateByUrl(this.route.snapshot.queryParamMap.get('returnUrl') || '/infos');
            },
            error: (err: HttpErrorResponse) => {
                // L'API répond 400 à un mauvais e-mail ou mot de passe ; le reste est une panne.
                this.error.set(err.status === 400
                    ? 'Veuillez vérifier vos informations de connexion'
                    : "L'API ne répond pas, réessayez dans un instant");
            }
        });
    }
}
