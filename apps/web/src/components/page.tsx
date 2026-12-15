import { ChevronLeft } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Link } from 'react-router';
import { buttonClasses } from './button.tsx';
import { cx } from './ui.tsx';

interface PageProps {
  title: string;
  /** Пояснение под заголовком страницы. */
  description?: ReactNode;
  /** Чип справа от заголовка, по центру его строки – «Черновик», «В архиве». */
  badge?: ReactNode;
  /** Справа от заголовка – главные действия страницы. */
  actions?: ReactNode;
  /** `narrow` – одна колонка для форм и настроек, `wide` – списки, `order` – маршрут заказа. */
  width?: 'narrow' | 'wide' | 'order';
  /** Кнопка «назад» слева от заголовка – у вложенных страниц (сотрудник → список). */
  back?: { to: string; label: string };
  children: ReactNode;
}

/** Страница внутри оболочки: крупный заголовок слева и блоки под ним. */
export function Page({
  title,
  description,
  badge,
  actions,
  width = 'wide',
  back,
  children,
}: PageProps) {
  useEffect(() => {
    document.title = `${title} – WebMotiv`;
  }, [title]);

  // relative – точка отсчёта для кнопки «назад» у левого края области контента.
  return (
    // min-h-full и flex-1 – страница не ниже экрана: строка формы с mt-auto встаёт к его низу.
    <div
      className={cx(
        'relative flex min-h-full flex-col',
        width === 'order' && '@container/order px-6',
      )}
    >
      <div
        className={cx(
          'mx-auto flex w-full flex-1 flex-col gap-6 pt-6 pb-12',
          width === 'narrow' && 'max-w-[680px] px-6',
          width === 'wide' && 'max-w-[1400px] px-6',
          width === 'order' && 'max-w-[1056px]',
        )}
      >
        <header className="flex min-h-9 flex-wrap items-end justify-between gap-3 pl-1">
          <div className="min-w-0">
            <div className="flex min-h-9 min-w-0 items-center gap-2">
              {back && (
                // У узкой страницы на широком экране кнопка с подписью прижата к левому краю
                // области контента, на одной высоте с заголовком; иначе – стрелка перед заголовком.
                <Link
                  to={back.to}
                  aria-label={`Назад: ${back.label}`}
                  title={back.label}
                  className={buttonClasses({
                    variant: 'ghost',
                    square: width !== 'narrow',
                    className: cx(
                      'text-muted',
                      width === 'narrow' &&
                        'max-lg:w-9 max-lg:px-0 lg:absolute lg:top-6 lg:left-6 lg:pl-2',
                    ),
                  })}
                >
                  <ChevronLeft
                    aria-hidden
                    size={18}
                    strokeWidth={1.75}
                    className={width === 'narrow' ? 'lg:inline-arrow' : undefined}
                  />
                  {width === 'narrow' && <span className="max-lg:hidden">{back.label}</span>}
                </Link>
              )}
              <h1 className="min-w-0 truncate text-2xl font-semibold tracking-[-0.02em] text-fg">
                {title}
              </h1>
              {badge && <div className="ml-1 flex shrink-0 items-center">{badge}</div>}
            </div>
            {description && <p className="mt-1 text-[13px] text-subtle">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}
