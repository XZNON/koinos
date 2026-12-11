import { useActAs, usePersonas } from '../api/demo.js';
import { useSession } from '../api/queries.js';
import { switcherOptions, switcherVisible } from '../lib/persona.js';
import { Select } from '../ui/index.js';

/** Header persona switcher (10 §7); rendered only when the server says it is available (INV-29). */
export function PersonaSwitcher() {
  const session = useSession();
  const personas = usePersonas();
  const actAs = useActAs();
  if (!session.data || !switcherVisible(session.data) || !personas.data) return null;
  const options = switcherOptions(session.data, personas.data);
  return (
    <label className="flex items-center gap-1 text-sm">
      <span className="sr-only">Act as</span>
      <Select
        dense
        data-testid="persona-switcher"

        value={options.find((o) => o.selected)?.id ?? ''}
        disabled={actAs.isPending}
        onChange={(e) => actAs.mutate(e.target.value === '' ? null : e.target.value)}
      >
        {options.map((o) => (
          <option key={o.id ?? 'self'} value={o.id ?? ''}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );
}
