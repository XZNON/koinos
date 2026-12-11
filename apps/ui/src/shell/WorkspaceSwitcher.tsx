import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { useApiClient } from '../api/context.js';
import { sessionKey, useSession } from '../api/queries.js';
import { isForge } from '../lib/runtime.js';
import { Select } from '../ui/index.js';

/**
 * Header switcher between the workspaces of the signed-in account (10 §1), shown only standalone and
 * only when the account has more than one, such as a linked Forge workspace (09 §2.3).
 */
export function WorkspaceSwitcher() {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useSession();
  const switchTo = useMutation({
    mutationFn: (workspaceId: string) => client.switchWorkspace(workspaceId),
    onSuccess: (next) => {
      queryClient.clear();
      queryClient.setQueryData(sessionKey, next);
      void navigate('/home', { replace: true });
    },
  });
  const data = session.data;
  if (isForge || !data || data.workspaces.length < 2) return null;
  return (
    <label className="flex items-center gap-1 text-sm">
      <span className="sr-only">Workspace</span>
      <Select
        dense
        value={data.workspace.id}
        disabled={switchTo.isPending}
        onChange={(e) => switchTo.mutate(e.target.value)}
      >
        {data.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </Select>
    </label>
  );
}
