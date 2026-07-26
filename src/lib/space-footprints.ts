export function getConcreteSpaceFootprint({
  spaceId,
  bookingTypeId,
  blocksByType,
}: {
  spaceId: string;
  bookingTypeId?: string | null;
  blocksByType: Map<string, Set<string>>;
}) {
  const key = bookingTypeId ?? spaceId;
  const blocked = blocksByType.get(key);

  return blocked && blocked.size > 0 ? new Set(blocked) : new Set([spaceId]);
}

export function getDisplaySpaceFootprint({
  spaceId,
  bookingTypeId,
  blocksByType,
}: {
  spaceId: string;
  bookingTypeId?: string | null;
  blocksByType: Map<string, Set<string>>;
}) {
  const concrete = getConcreteSpaceFootprint({ spaceId, bookingTypeId, blocksByType });
  const display = new Set<string>(concrete);

  display.add(spaceId);
  if (bookingTypeId) display.add(bookingTypeId);

  for (const [typeId, blocked] of blocksByType) {
    if (footprintsIntersect(concrete, blocked)) {
      display.add(typeId);
    }
  }

  return display;
}

export function footprintsIntersect(left: Set<string>, right: Set<string>) {
  for (const spaceId of left) {
    if (right.has(spaceId)) return true;
  }

  return false;
}