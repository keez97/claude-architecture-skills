import { MAX_PER_LINE } from '../store/shopStore';

interface Props {
  id: string;
  value: number;
  max?: number;
  onChange: (quantity: number) => void;
}

export function QuantityInput({ id, value, max = MAX_PER_LINE, onChange }: Props) {
  const limit = Math.max(1, Math.min(max, MAX_PER_LINE));

  function change(next: number) {
    if (Number.isFinite(next)) {
      onChange(Math.max(1, Math.min(limit, Math.floor(next))));
    }
  }

  return (
    <div className="quantity">
      <button type="button" onClick={() => change(value - 1)} disabled={value <= 1} aria-label="One fewer">
        −
      </button>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={limit}
        value={value}
        onChange={(event) => change(Number(event.target.value))}
      />
      <button type="button" onClick={() => change(value + 1)} disabled={value >= limit} aria-label="One more">
        +
      </button>
    </div>
  );
}
