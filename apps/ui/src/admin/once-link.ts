/**
 * An invitation or reset link is shown once (DN-1). It lives only in component state: it is never
 * put in the query cache, local storage or the URL, and closing the dialog drops it.
 */
export interface OnceLinkState {
  link: string | null;
  label: string | null;
}

export const noLink: OnceLinkState = { link: null, label: null };

export function showLink(label: string, link: string | undefined): OnceLinkState {
  return link ? { link, label } : noLink;
}

export function closeLink(_state: OnceLinkState): OnceLinkState {
  return noLink;
}
