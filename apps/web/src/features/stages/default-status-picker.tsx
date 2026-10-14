import { useStatuses } from '../../api/statuses.ts';
import { Select } from '../../components/select.tsx';
import { Field } from '../../components/ui.tsx';

interface DefaultStatusPickerProps {
  value: number | null;
  onChange: (value: number | null) => void;
  error?: string | undefined;
}

/** Статус, который подзаказ получает, когда приходит на этап. */
export function DefaultStatusPicker({ value, onChange, error }: DefaultStatusPickerProps) {
  const statuses = useStatuses();
  // Встроенный «Отменён» ставится только отменой; архивные – не предлагаем, кроме уже выбранного.
  const options = (statuses.data ?? []).filter(
    (status) => !status.system && (!status.archived || status.id === value),
  );
  return (
    <Field label="Статус при входе на этап" error={error}>
      {({ id, describedBy, invalid }) => (
        <Select
          id={id}
          value={value === null ? '' : String(value)}
          options={[
            { value: '', label: 'Не менять' },
            ...options.map((status) => ({ value: String(status.id), label: status.name })),
          ]}
          onChange={(next) => onChange(next === '' ? null : Number(next))}
          aria-describedby={describedBy}
          aria-invalid={invalid}
        />
      )}
    </Field>
  );
}
