import type { HouseLevel } from '@koinos/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useCreateInvitation } from '../api/places.js';
import { OnceLinkDialog } from './OnceLinkDialog.js';
import { closeLink, noLink, showLink, type OnceLinkState } from './once-link.js';

/** Invite a member, optionally into a House. The link is held in this component's state only. */
export function InviteForm({ houseId }: { houseId?: string }) {
  const create = useCreateInvitation();
  const [email, setEmail] = useState('');
  const [level, setLevel] = useState<HouseLevel>('full');
  const [link, setLink] = useState<OnceLinkState>(noLink);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      {
        kind: 'member',
        email: email.trim() || undefined,
        ...(houseId ? { houseId, houseLevel: level } : {}),
        roomIds: [],
      },
      {
        onSuccess: (out) => {
          setLink(showLink('Invitation', out.link));
          setEmail('');
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 text-sm">
      <label className="flex flex-col gap-1">
        Invite by email
        <input
          type="email"
          required
          className="rounded border border-gray-300 p-1"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      {houseId && (
        <label className="flex flex-col gap-1">
          Grant level
          <select
            className="rounded border border-gray-300 p-1"
            value={level}
            onChange={(e) => setLevel(e.target.value as HouseLevel)}
          >
            <option value="full">Full (all rooms)</option>
            <option value="explicit">Explicit (chosen rooms)</option>
          </select>
        </label>
      )}
      <button
        type="submit"
        disabled={create.isPending}
        className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
      >
        Create invitation
      </button>
      {create.isError && (
        <p role="alert" className="w-full text-red-700">
          {create.error.message}
        </p>
      )}
      <div className="w-full">
        <OnceLinkDialog state={link} onClose={() => setLink(closeLink(link))} />
      </div>
    </form>
  );
}
