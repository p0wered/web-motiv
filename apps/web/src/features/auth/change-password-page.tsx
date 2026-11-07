import { ChevronLeft, KeyRound } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useChangePassword, useLogout } from '../../api/auth.ts';
import { isApiError } from '../../api/client.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { Button } from '../../components/button.tsx';
import { CARD, cx, Notice } from '../../components/ui.tsx';
import { NewPasswordFields, newPasswordReady } from './new-password-fields.tsx';

/** Первый вход с временным паролем: пока сотрудник не задаст свой, дальше не пустит. */
export function ChangePasswordPage() {
  const me = useCurrentUser();
  const change = useChangePassword();
  const logout = useLogout();
  const navigate = useNavigate();
  const [form, setForm] = useState({ password: '', confirmation: '' });
  const errors = isApiError(change.error, 422) ? change.error.fields : {};
  const notice = change.error && !isApiError(change.error, 422) ? change.error.message : null;

  useEffect(() => {
    document.title = 'Новый пароль – WebMotiv';
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (change.isPending) return;
    change.mutate(form, { onSuccess: () => navigate('/', { replace: true }) });
  };

  return (
    <div className="flex min-h-full flex-col">
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 pb-[12vh]">
        <div className="flex items-center gap-3">
          <KeyRound aria-hidden className="text-accent" size="20px"/>
          <h1 className="text-lg font-semibold">Создание пароля</h1>
        </div>

        <form
          onSubmit={submit}
          className={cx(CARD, 'flex w-full max-w-95 flex-col gap-4 p-5')}
          noValidate
        >
          <input type="text" autoComplete="username" value={me.login} readOnly hidden />
          <NewPasswordFields
            password={form.password}
            confirmation={form.confirmation}
            login={me.login}
            showHint={false}
            onPasswordChange={(password) => setForm({ ...form, password })}
            onConfirmationChange={(confirmation) => setForm({ ...form, confirmation })}
            errors={errors}
          />
          {notice && <Notice tone="error">{notice}</Notice>}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="lg"
              icon={ChevronLeft}
              className="[&_svg]:size-5"
              aria-label="Выйти"
              title="Выйти"
              onClick={() =>
                logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })
              }
            />
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="flex-1"
              disabled={
                change.isPending || !newPasswordReady(form.password, form.confirmation, me.login)
              }
            >
              {change.isPending ? 'Сохранение…' : 'Продолжить'}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
