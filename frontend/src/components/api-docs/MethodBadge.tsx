import type { Tone } from '../../api/types';
import { Badge } from '../ui/Badge';

const METHOD_TONES: Record<string, Tone> = {
  GET: 'info',
  POST: 'success',
  PATCH: 'warning',
  DELETE: 'danger',
};

interface MethodBadgeProps {
  method: string;
}

export function MethodBadge({ method }: MethodBadgeProps) {
  const tone = METHOD_TONES[method] ?? 'neutral';
  return (
    <Badge tone={tone} size="sm" className="font-mono text-[11px] tracking-wide">
      {method}
    </Badge>
  );
}
