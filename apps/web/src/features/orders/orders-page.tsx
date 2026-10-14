import { ORDER_LIST_VIEWS, type OrderListView } from '@webmotiv/shared';
import { Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useDirectory, useOrders, useStageOptions } from '../../api/orders.ts';
import { useStatuses } from '../../api/statuses.ts';
import { useTemplates } from '../../api/templates.ts';
import { useCan, useCurrentUser } from '../../app/session.tsx';
import { buttonClasses } from '../../components/button.tsx';
import { FILTER_PILL, FilterSelect, filterPillTone } from '../../components/filter-select.tsx';
import { Page } from '../../components/page.tsx';
import { Pagination } from '../../components/pagination.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { EmptyState, LoadError, Loading } from '../../components/status.tsx';
import { cx } from '../../components/ui.tsx';
import { shortName } from '../../lib/format.ts';
import { OrdersTable, type SortState } from './orders-table.tsx';

const PAGE_SIZE = 50;

const VIEWS: { value: OrderListView; label: string }[] = [
  { value: 'active', label: 'В работе' },
  { value: 'drafts', label: 'Черновики' },
  { value: 'archive', label: 'Архив' },
  { value: 'all', label: 'Все' },
];

const isView = (value: string | null): value is OrderListView =>
  (ORDER_LIST_VIEWS as readonly (string | null)[]).includes(value);

/** Поиск отправляется, когда сотрудник перестал печатать. */
function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/**
 * Заказы (REWORK.md §5.2): группы по заказу; сортировка и фильтр по этапу или статусу — строка
 * на подзаказ. Вид — в адресе (из черновика «назад» возвращает к черновикам).
 */
export function OrdersPage() {
  const me = useCurrentUser();
  const canCreate = useCan('orders.create');
  const canReadTemplates = useCan('orders.create', 'templates.manage');
  const [params, setParams] = useSearchParams();
  const rawView = params.get('view');
  const view: OrderListView = isView(rawView) ? rawView : 'active';
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({
    stageId: '',
    statusId: '',
    responsibleId: '',
    templateId: '',
    mine: false,
  });
  const [sort, setSort] = useState<SortState>({ sort: 'created', dir: 'desc' });
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search.trim());

  const query = useOrders({
    view,
    search: debounced,
    sort: sort.sort,
    dir: sort.dir,
    page,
    limit: PAGE_SIZE,
    ...(filters.mine ? { mine: 'true' as const } : {}),
    ...(filters.stageId ? { stageId: Number(filters.stageId) } : {}),
    ...(filters.statusId ? { statusId: Number(filters.statusId) } : {}),
    ...(filters.responsibleId ? { responsibleId: Number(filters.responsibleId) } : {}),
    ...(filters.templateId ? { templateId: Number(filters.templateId) } : {}),
  });
  const stages = useStageOptions();
  const statuses = useStatuses();
  const templates = useTemplates();
  const users = useDirectory();

  // Новый фильтр или сортировка — снова с первой страницы.
  const change = <K extends keyof typeof filters>(key: K, value: (typeof filters)[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };
  const filtered =
    debounced !== '' || Object.values(filters).some((value) => value !== '' && value !== false);
  const data = query.data;

  return (
    <Page
      title="Заказы"
      actions={
        canCreate && (
          <Link to="/orders/new" className={buttonClasses({ variant: 'primary', rounded: 'xl' })}>
            <Plus aria-hidden size={15} strokeWidth={1.75} />
            Новый заказ
          </Link>
        )
      }
    >
      {/* Одна строка: поиск забирает свободное место, фильтры — таблетки шириной с подпись. */}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Какие заказы показать"
          value={view}
          onChange={(next) => {
            setParams(next === 'active' ? {} : { view: next }, { replace: true });
            setPage(1);
          }}
          segments={VIEWS}
        />
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">Поиск по номеру, системному ID и покупателю</span>
          <Search
            aria-hidden
            size={15}
            strokeWidth={1.75}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Номер, системный ID или покупатель"
            className="h-9 w-full rounded-xl border border-transparent bg-surface pr-3 pl-9 text-sm text-fg outline-none placeholder:text-subtle focus:border-accent"
          />
        </label>
        <FilterSelect
          label="Этап"
          value={filters.stageId}
          onChange={(value) => change('stageId', value)}
          options={[
            { value: '', label: 'Все этапы' },
            ...(stages.data ?? []).map((stage) => ({
              value: String(stage.id),
              label: stage.archived ? `${stage.name} (архив)` : stage.name,
            })),
          ]}
        />
        <FilterSelect
          label="Статус"
          value={filters.statusId}
          onChange={(value) => change('statusId', value)}
          options={[
            { value: '', label: 'Все статусы' },
            ...(statuses.data ?? []).map((status) => ({
              value: String(status.id),
              label: status.name,
            })),
          ]}
        />
        <FilterSelect
          label="Ответственный"
          value={filters.responsibleId}
          onChange={(value) => change('responsibleId', value)}
          options={[
            { value: '', label: 'Все ответственные' },
            { value: String(me.id), label: 'Я' },
            ...(users.data ?? [])
              .filter((user) => user.id !== me.id)
              .map((user) => ({ value: String(user.id), label: shortName(user.fullName) })),
          ]}
        />
        {canReadTemplates && (
          <FilterSelect
            label="Схема"
            value={filters.templateId}
            onChange={(value) => change('templateId', value)}
            options={[
              { value: '', label: 'Все схемы' },
              ...(templates.data ?? []).map((template) => ({
                value: String(template.id),
                label: template.name,
              })),
            ]}
          />
        )}
        <button
          type="button"
          aria-pressed={filters.mine}
          title="Заказы, в схеме которых есть ваш этап: пройденный, текущий или впереди"
          onClick={() => change('mine', !filters.mine)}
          className={cx(FILTER_PILL, filterPillTone(filters.mine))}
        >
          Мои этапы
        </button>
      </div>

      {query.isPending && <Loading />}
      {query.isError && <LoadError error={query.error} onRetry={() => void query.refetch()} />}
      {data && data.items.length === 0 && (
        <EmptyState
          title={
            filtered ? 'Ничего не нашлось' : view === 'drafts' ? 'Черновиков нет' : 'Заказов нет'
          }
        />
      )}
      {data && data.items.length > 0 && (
        <>
          <OrdersTable
            items={data.items}
            flat={data.flat}
            label="Заказы"
            sort={sort}
            onSort={(next) => {
              setSort(next);
              setPage(1);
            }}
          />
          {data.total > PAGE_SIZE && (
            <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />
          )}
        </>
      )}
    </Page>
  );
}
