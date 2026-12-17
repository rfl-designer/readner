import { useEffect, useState } from "react";

export type Route = { name: "home" } | { name: "pr"; repo: string; number: number } | { name: "connect"; id: string };

export function parseHash(hash: string): Route {
  const c = /^#\/connect\/([A-Za-z0-9_-]{8,64})$/.exec(hash);
  if (c) return { name: "connect", id: c[1] };
  const m = /^#\/pr\/([^/]+\/[^/]+)\/(\d+)$/.exec(hash);
  return m ? { name: "pr", repo: decodeURIComponent(m[1]), number: Number(m[2]) } : { name: "home" };
}

export const prHref = (repo: string, number: number) => `#/pr/${repo}/${number}`;

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
