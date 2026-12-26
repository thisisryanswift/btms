import { useCallback, useState } from 'react';

/** Set of IDs, such as expanded or selected rows, with a toggle for one of them */
export function useToggleSet() {
  const [ids, setIds] = useState<Set<string>>(new Set());

  const toggle = useCallback((id: string) => {
    setIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }, []);

  return [ids, toggle, setIds] as const;
}
