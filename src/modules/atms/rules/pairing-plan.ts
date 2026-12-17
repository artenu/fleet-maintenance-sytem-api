export interface PairingTruck {
  id: string;
  unitCode: string;
  currentChassisId: string | null;
  /** Chassis according to ATMS (null = bobtail); undefined = ATMS gives no usable answer. */
  desiredChassisId: string | null | undefined;
}

export interface PairingChange {
  vehicleId: string;
  unitCode: string;
  fromChassisId: string | null;
  toChassisId: string | null;
}

export interface PairingPlan {
  changes: PairingChange[];
  /** Trucks whose ATMS chassis is also claimed by another truck. */
  doubleClaims: PairingTruck[];
}

/**
 * What must change so FMS pairs trucks and chassis like ATMS, with every chassis under at
 * most one truck. A truck ATMS says nothing about keeps its chassis unless it was claimed.
 */
export function planPairings(trucks: PairingTruck[]): PairingPlan {
  const owner = new Map<string, string>();
  const target = new Map<string, string | null>();
  const doubleClaims: PairingTruck[] = [];

  // the truck already holding the chassis wins when ATMS lists it twice
  const isHolder = (truck: PairingTruck): boolean =>
    truck.desiredChassisId === truck.currentChassisId;
  const known = trucks
    .filter((truck) => truck.desiredChassisId !== undefined)
    .sort((a, b) => Number(isHolder(b)) - Number(isHolder(a)));
  for (const truck of known) {
    const wanted = truck.desiredChassisId ?? null;
    if (wanted && owner.has(wanted)) {
      doubleClaims.push(truck);
      target.set(truck.id, null);
      continue;
    }
    if (wanted) {
      owner.set(wanted, truck.id);
    }
    target.set(truck.id, wanted);
  }
  for (const truck of trucks) {
    if (!target.has(truck.id)) {
      const current = truck.currentChassisId;
      target.set(truck.id, current && owner.has(current) ? null : current);
    }
  }

  const changes = trucks
    .map((truck) => ({
      vehicleId: truck.id,
      unitCode: truck.unitCode,
      fromChassisId: truck.currentChassisId,
      toChassisId: target.get(truck.id) ?? null,
    }))
    .filter((change) => change.fromChassisId !== change.toChassisId);
  return { changes, doubleClaims };
}
