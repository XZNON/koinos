import { Link } from 'react-router';

/** 10 §1: a missing page and a page the viewer may not see look the same. */
export function NotFound() {
  return (
    <div className="p-6">
      <h1 className="text-lg font-semibold">Not found or no access</h1>
      <Link to="/home" className="text-sm underline">
        Go to Home
      </Link>
    </div>
  );
}
