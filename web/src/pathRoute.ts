/** Walk order. A hop index only addresses the links of the walk it was taken from. */
export function pathRouteId(nodes: { id: string }[]): string {
  return nodes.map((node) => node.id).join(">");
}

/**
 * Hop to pulse on the path graph.
 * A regenerated walk keeps the same indexes and would otherwise light a different edge.
 */
export function pathHopForRoute(
  track: { hopIndex?: number; routeId?: string } | undefined,
  routeId: string,
): number | undefined {
  if (!track || !routeId || track.routeId !== routeId || track.hopIndex == null) return undefined;
  return track.hopIndex;
}
