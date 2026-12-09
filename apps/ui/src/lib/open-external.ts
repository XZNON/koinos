export interface ExternalLinkProps {
  href: string;
  target?: '_blank';
  rel?: string;
  onClick?: (event: { preventDefault(): void }) => void;
}

/**
 * Props for an external link (10 §6): a plain new-tab anchor standalone (`open` is null); in Forge
 * the click goes to `router.open()`, because the Custom UI iframe cannot open windows itself.
 */
export function externalLinkProps(
  href: string,
  open: ((url: string) => unknown) | null,
): ExternalLinkProps {
  if (open === null) return { href, target: '_blank', rel: 'noopener noreferrer' };
  return {
    href,
    onClick: (event) => {
      event.preventDefault();
      void open(href);
    },
  };
}

/** Props for an `<a>` in the current build. The Forge branch is a build-time literal. */
export function useExternalLink(href: string): ExternalLinkProps {
  if (import.meta.env.MODE !== 'forge') return externalLinkProps(href, null);
  return externalLinkProps(href, (url) =>
    import('@forge/bridge').then(({ router }) => router.open(url)),
  );
}
