import { Navigate, useParams } from 'react-router';
import { isNotFound } from '../api/client.js';
import { useAction } from '../api/sends.js';
import { NotFound } from './NotFound.js';

/** `/actions/:actionId` (a notification target) goes to the draft that owns the send. */
export function ActionRedirect() {
  const { actionId } = useParams();
  const action = useAction(actionId ?? '');
  if (!actionId) return <NotFound />;
  if (action.isPending) return <p className="p-6 text-sm text-gray-500">Loading…</p>;
  if (action.isError) {
    return isNotFound(action.error) ? (
      <NotFound />
    ) : (
      <p className="p-6 text-sm text-red-700">Could not load this send. Reload to retry.</p>
    );
  }
  return (
    <Navigate to={`/rooms/${action.data.roomId}/artifacts/${action.data.artifactId}`} replace />
  );
}
