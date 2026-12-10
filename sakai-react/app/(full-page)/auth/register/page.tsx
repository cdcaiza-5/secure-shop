'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from 'primereact/button';
import { BusyDialog, Notices, validateForm } from '@/lib/feedback';
import { NewUserFields } from '@/lib/new-user-fields';
import { InputText } from '@/lib/icon-input';
import { api, usersApiUrl } from '@/lib/users-api';

type RegisterResult = {
    username: string;
    requiresEmailVerification?: boolean;
    challengeId?: string;
    emailSent?: boolean;
};

type Verification = {
    username: string;
    challengeId: string;
    email: string;
    emailSent: boolean;
};

export default function RegisterPage() {
    const router = useRouter();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [verification, setVerification] = useState<Verification | null>(null);
    const [verified, setVerified] = useState(false);
    const [notice, setNotice] = useState('');

    async function register(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const validation = validateForm(event.currentTarget);
        if (validation) {
            setError(validation);
            return;
        }
        const values = Object.fromEntries(new FormData(event.currentTarget));
        if (values.password !== values.confirmPassword) {
            setError('Las contraseñas no coinciden.');
            return;
        }
        setError('');
        setBusy(true);
        try {
            const response = await api<RegisterResult>('/users/register', {
                method: 'POST', body: JSON.stringify(values)
            });
            if (response.requiresEmailVerification && response.challengeId) {
                setVerification({
                    username: response.username,
                    challengeId: response.challengeId,
                    email: String(values.email),
                    emailSent: response.emailSent !== false,
                });
            } else {
                setVerification({ username: response.username, challengeId: '', email: '', emailSent: true });
                setVerified(true);
            }
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function verify(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!verification) return;
        const code = String(new FormData(event.currentTarget).get('code') ?? '');
        if (!/^[0-9]{6}$/.test(code)) {
            setError('Ingresa el código de seis dígitos.');
            return;
        }
        setError('');
        setBusy(true);
        try {
            await api('/auth/email-verification/verify', {
                method: 'POST',
                body: JSON.stringify({ challengeId: verification.challengeId, code }),
            });
            setVerified(true);
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function resend() {
        if (!verification) return;
        setError('');
        setNotice('');
        setBusy(true);
        try {
            await api('/auth/email-verification/resend', {
                method: 'POST', body: JSON.stringify({ email: verification.email }),
            });
            setNotice('Si la cuenta está pendiente, enviamos un código nuevo.');
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }

    return (
        <main className="surface-ground min-h-screen flex align-items-center justify-content-center p-4">
            <BusyDialog visible={busy} label="Procesando" />
            <section className="surface-card border-round-xl shadow-2 p-5 w-full" style={{ maxWidth: '45rem' }}>
                <h1 className="mt-0 mb-2">Crear cuenta en SecureShop</h1>
                {verified ? (
                    <>
                        <Notices severity="success" text={`Tu correo quedó verificado. Tu nombre de usuario es ${verification?.username}.`} />
                        <Button icon="pi pi-sign-in" label="Ir al inicio de sesión" type="button" className="mt-3"
                            onClick={() => router.push('/auth/login')} />
                    </>
                ) : verification ? (
                    <form noValidate onSubmit={verify} className="flex flex-column gap-3">
                        <Notices severity={verification.emailSent ? 'info' : 'warn'}
                            text={verification.emailSent
                                ? `Enviamos un código de seis dígitos a ${verification.email}. Vence en cinco minutos.`
                                : 'La cuenta se creó, pero el correo no está disponible. Contacta al administrador o reintenta el envío.'} />
                        <Notices text={error} />
                        <Notices severity="success" text={notice} />
                        <label htmlFor="verification-code">Código de verificación</label>
                        <InputText id="verification-code" name="code" inputMode="numeric" autoComplete="one-time-code"
                            pattern="[0-9]{6}" maxLength={6} icon="key" required />
                        <Button icon="pi pi-check" label="Verificar correo" type="submit" loading={busy} />
                        <Button icon="pi pi-refresh" label="Reenviar código" type="button" text disabled={busy} onClick={resend} />
                    </form>
                ) : (
                    <form noValidate onSubmit={register} className="flex flex-column gap-3">
                        <p className="m-0">Regístrate como cliente. Usa un correo al que tengas acceso y una contraseña de al menos 12 caracteres.</p>
                        <Notices text={error} />
                        <NewUserFields registration />
                        <Button icon="pi pi-user-plus" label="Crear cuenta" type="submit" loading={busy} />
                    </form>
                )}
                {!verification && <Button icon="pi pi-google" label="Registrarme con Google" type="button" outlined className="mt-3"
                    disabled={busy} onClick={() => window.location.assign(usersApiUrl + '/auth/google')} />}
                <Button icon="pi pi-arrow-left" label="Ir al inicio de sesión" type="button" text className="mt-3"
                    disabled={busy} onClick={() => router.push('/auth/login')} />
            </section>
        </main>
    );
}