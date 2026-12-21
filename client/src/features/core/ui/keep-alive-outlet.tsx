import {
  Activity,
  useLayoutEffect,
  // oxlint-disable-next-line stack/no-component-state -- This state holds the rendered routes that the outlet keeps, not UI state.
  useState,
  type ReactNode,
} from "react";
import {
  UNSAFE_LocationContext as LocationContext,
  useLocation,
  useNavigationType,
  useOutlet,
  type Location,
  type NavigationType,
} from "react-router";
import { KeepAliveContext } from "../logic/keep-alive-context.js";
import { KeepAliveScopeLogic } from "./keep-alive-scope-logic.js";
import { useLogic } from "../logic/use-logic.js";
import { useFrontendApp } from "./frontend-app-context.js";

/** The most routes that the outlet keeps, with the route that shows. */
const KEPT_ROUTES = 5;

interface KeptRoute {
  key: string;
  location: Location;
  /** The route's element when it last showed. */
  element: ReactNode;
}

interface Kept {
  routes: KeptRoute[];
  /** The keys of `routes`, least recently shown first. */
  order: string[];
  current: string;
}

const pathAndQuery = (location: Location) =>
  `${location.pathname}${location.search}`;

/**
 * Gives the routes after the last visit to `key`. A replace navigation drops
 * the route that it leaves, because no history entry leads back to it.
 */
function keep(
  kept: Kept,
  next: KeptRoute,
  navigationType: NavigationType,
  limit: number,
): Kept {
  const dropped = new Set<string>();
  if (navigationType === "REPLACE" && kept.current !== next.key) {
    dropped.add(kept.current);
  }
  const order = [
    ...kept.order.filter((key) => key !== next.key && !dropped.has(key)),
    next.key,
  ];
  for (const key of order.splice(0, Math.max(0, order.length - limit))) {
    dropped.add(key);
  }
  const routes = kept.routes.filter(
    ({ key }) => key !== next.key && !dropped.has(key),
  );
  // A kept route stays at its place in the list, so React keeps its tree.
  const index = kept.routes.findIndex(({ key }) => key === next.key);
  routes.splice(index < 0 ? routes.length : index, 0, next);
  return { routes, order, current: next.key };
}

/**
 * An `Outlet` that keeps the last routes that it rendered, in a hidden
 * `Activity`, so that a page that the user comes back to shows at once, with
 * its state and its scroll position. Each kept route renders with its own
 * location, so `useParams` and `useLocation` give the values of that route.
 *
 * A Logic of a hidden route stays, and gets the changes of the global caches
 * through its readers. `useLogic` tells it that it is not active, so it runs
 * no polls. Effects of a hidden route are disconnected, so its listeners, its
 * document title, and its focus do not act.
 */
export function KeepAliveOutlet({
  context,
  limit = KEPT_ROUTES,
  routeKey = pathAndQuery,
}: {
  /** The outlet context, as `Outlet` takes it. */
  context?: unknown;
  limit?: number;
  /**
   * Two locations with one key show one page. The default is the path and
   * the query. A project whose pages keep a tab or a search in the query
   * gives the path only, so that a change of the query keeps the page.
   */
  routeKey?: (location: Location) => string;
}) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const outlet = useOutlet(context);
  const key = routeKey(location);
  const [kept, setKept] = useState<Kept>(() => ({
    routes: [{ key, location, element: outlet }],
    order: [key],
    current: key,
  }));
  let shown = kept;
  const current = kept.routes.find((route) => route.key === kept.current);
  // A new query under the same key updates the location of the kept route.
  if (kept.current !== key || current?.location !== location) {
    shown = keep(
      kept,
      { key, location, element: outlet },
      navigationType,
      limit,
    );
    setKept(shown);
  }

  return shown.routes.map((route) => (
    <KeptRouteView
      key={route.key}
      hidden={route.key !== key}
      location={route.key === key ? location : route.location}
      navigationType={navigationType}
    >
      {route.key === key ? outlet : route.element}
    </KeptRouteView>
  ));
}

function KeptRouteView({
  hidden,
  location,
  navigationType,
  children,
}: {
  hidden: boolean;
  location: Location;
  navigationType: NavigationType;
  children: ReactNode;
}) {
  const { windowScroll } = useFrontendApp().services;
  const { logic } = useLogic({
    LogicClass: KeepAliveScopeLogic,
    deps: {},
    inputs: { hidden },
  });

  // Effect: a window scroll listener saves the position of the route that
  // shows, and a route that shows again gets its position back.
  useLayoutEffect(() => {
    if (hidden) {
      return;
    }
    windowScroll.scrollTo(logic.savedScroll);
    return windowScroll.listen((position) => logic.saveScroll(position));
  }, [hidden, logic, windowScroll]);

  return (
    <Activity mode={hidden ? "hidden" : "visible"}>
      <KeepAliveContext value={logic}>
        <LocationContext value={{ location, navigationType }}>
          {children}
        </LocationContext>
      </KeepAliveContext>
    </Activity>
  );
}
