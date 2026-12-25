import { formatMoney } from '../lib/format';

interface Props {
  cents: number;
  className?: string;
}

export function Price({ cents, className }: Props) {
  return <span className={className ?? 'price'}>{formatMoney(cents)}</span>;
}
