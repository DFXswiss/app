import { MouseEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { TRADE_RESET } from '../util/app-param-names';
import { normalizeRoute } from '../util/deleted-address';
import { useAppParams } from './app-params.hook';
import { useNavigation } from './navigation.hook';

export function useTradeNavigation(): {
  href: (path: string) => string;
  onClick: (event: MouseEvent<HTMLElement>, path: string) => void;
} {
  const { pathname, search } = useLocation();
  const { navigate } = useNavigation();
  const { setParams } = useAppParams();
  const currentPath = normalizeRoute(pathname);

  function href(path: string): string {
    if (path === currentPath) return `${pathname}${search}`;

    const params = new URLSearchParams(search);
    TRADE_RESET.urlParams.forEach((param) => params.delete(param));
    params.set(TRADE_RESET.queryParam, TRADE_RESET.queryValue);
    return `${path}?${params.toString()}`;
  }

  function onClick(event: MouseEvent<HTMLElement>, path: string): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    if (path === currentPath) return;

    setParams(TRADE_RESET.appParams);
    navigate({ pathname: path }, { clearParams: TRADE_RESET.urlParams });
  }

  return { href, onClick };
}
