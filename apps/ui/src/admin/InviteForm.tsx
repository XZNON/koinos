import type { HouseLevel } from '@koinos/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useCreateInvitation } from '../api/places.js';
import { Button, Field, Input, Select } from '../ui/index.js';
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
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 text-sm">
      <Field label="Invite by email" className="min-w-56 flex-1">
        <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      {houseId && (
        <Field label="Grant level" className="min-w-48">
          <Select value={level} onChange={(e) => setLevel(e.target.value as HouseLevel)}>
            <option value="full">Full (all rooms)</option>
            <option value="explicit">Explicit (chosen rooms)</option>
          </Select>
        </Field>
      )}
      <Button type="submit" variant="primary" loading={create.isPending}>
        Create invitation
      </Button>
      {create.isError && (
        <p role="alert" className="w-full text-danger-ink">
          {create.error.message}
        </p>
      )}
      <div className="w-full">
        <OnceLinkDialog state={link} onClose={() => setLink(closeLink(link))} />
      </div>
    </form>
  );
}
