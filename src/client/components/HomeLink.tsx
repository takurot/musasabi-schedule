import {
  createContext,
  useContext,
  type MouseEvent,
  type RefObject,
} from 'react';

export type HomeNavigationGuard = (
  navigate: () => void,
  pathname: string,
) => boolean;

export const HomeNavigationContext =
  createContext<RefObject<HomeNavigationGuard | null> | null>(null);

export function useHomeNavigation() {
  const navigation = useContext(HomeNavigationContext);
  return (event: MouseEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link = event.currentTarget;
    if (!(link instanceof HTMLAnchorElement)) return;
    const href = link.href;
    if (navigation?.current?.(() => location.assign(href), link.pathname))
      event.preventDefault();
  };
}

export function HomeLink({
  href = '/',
  label = 'ホームに戻る',
}: {
  href?: string;
  label?: string;
}) {
  const onClick = useHomeNavigation();
  return (
    <a
      href={href}
      onClick={onClick}
      className="flex min-h-tap w-fit items-center rounded-lg text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
    >
      {label}
    </a>
  );
}
