import { SearchX } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '../ui/index.js';

/** 10 §1: a missing page and a page the viewer may not see look the same. */
export function NotFound() {
  return (
    <div className="p-6">
      <EmptyState
        icon={SearchX}
        title="Not found or no access"
        action={
          <Link to="/home" className="text-sm font-medium text-accent-ink underline">
            Go to Home
          </Link>
        }
      />
    </div>
  );
}
