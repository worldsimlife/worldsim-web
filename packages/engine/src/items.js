// Single item ledger. One record per thing: holder (on a person) or
// location (left in the scene), plus a worn flag separating outfit
// from carried items. Outfit / carried / scene lists are derived
// views of this ledger, never separate books that can disagree.
// Legacy states carried three lists (outfit, items/inventory,
// sceneItems); ledgerOf merges them read-only, migrateLedger writes
// the merged ledger back and re-derives the legacy fields so older
// readers keep working.

const norm = (name) => String(name ?? '').trim();

export function ledgerOf(state) {
  const entries = [];
  const byName = new Map();
  const add = (entry) => {
    const name = norm(entry.name);
    if (!name) return null;
    const hit = byName.get(name);
    if (hit) {
      // Scene-ledger entries are authoritative whole: a thing the
      // scene ledger leaves on the table stays there even if a legacy
      // carried list also names it. Legacy lists only contribute
      // names the ledger does not know, plus the worn flag when the
      // holder already agrees.
      if (entry.worn && hit.holder && entry.holder === hit.holder) hit.worn = true;
      return hit;
    }
    const e = {
      id: entry.id ?? `item-legacy-${entries.length + 1}`,
      name,
      holder: entry.holder ?? null,
      location: entry.holder ? null : (entry.location ?? null),
      spot: entry.spot ?? null,
      worn: !!entry.worn,
      status: entry.status ?? 'present',
    };
    entries.push(e);
    byName.set(name, e);
    return e;
  };
  for (const i of state.sceneItems ?? []) {
    if (i.status !== 'gone') add(i);
  }
  const playerName = state.player?.name;
  // Legacy outfit lists sometimes hold whole state descriptions
  // ("黑帽摘下放在椅上，衬衫敞开…") rather than item names; those
  // are not things and do not enter the ledger.
  const isItemName = (name) => norm(name).length <= 14 && !/[，。；、]/.test(norm(name));
  for (const name of state.player?.outfit ?? []) {
    if (isItemName(name)) add({ name, holder: playerName, worn: true });
  }
  for (const name of state.player?.inventory ?? []) add({ name, holder: playerName });
  for (const [charName, c] of Object.entries(state.characters ?? {})) {
    for (const name of c.outfit ?? []) {
      if (isItemName(name)) add({ name, holder: charName, worn: true });
    }
    for (const name of c.items ?? []) add({ name, holder: charName });
  }
  // Gone entries stay on the books so ids/names are not reused.
  for (const i of state.sceneItems ?? []) {
    if (i.status === 'gone' && !byName.has(norm(i.name))) entries.push({ ...i, worn: !!i.worn });
  }
  return entries;
}

export function wornOf(state, holder) {
  return ledgerOf(state)
    .filter((i) => i.status !== 'gone' && i.holder === holder && i.worn)
    .map((i) => i.name);
}

export function carriedOf(state, holder) {
  return ledgerOf(state)
    .filter((i) => i.status !== 'gone' && i.holder === holder && !i.worn)
    .map((i) => i.name);
}

/** Write the merged ledger back and re-derive legacy list fields. */
export function migrateLedger(state) {
  state.sceneItems = ledgerOf(state);
  syncDerived(state);
  return state;
}

export function syncDerived(state) {
  const entries = (state.sceneItems ?? []).filter((i) => i.status !== 'gone');
  const pick = (holder, worn) => entries
    .filter((i) => i.holder === holder && !!i.worn === worn)
    .map((i) => i.name);
  if (state.player) {
    state.player.outfit = pick(state.player.name, true);
    state.player.inventory = pick(state.player.name, false);
  }
  for (const [name, c] of Object.entries(state.characters ?? {})) {
    c.outfit = pick(name, true);
    c.items = pick(name, false);
  }
}

/**
 * Reconcile a full outfit list for one holder into the ledger:
 * listed things become worn by them (created if new), previously
 * worn things no longer listed drop to carried.
 */
export function setOutfit(state, holder, names) {
  const wanted = names.map(norm).filter(Boolean);
  for (const i of state.sceneItems) {
    if (i.status !== 'gone' && i.holder === holder && i.worn && !wanted.includes(i.name)) {
      i.worn = false;
    }
  }
  for (const name of wanted) {
    let item = state.sceneItems.find((i) => i.status !== 'gone' && i.name === name);
    if (!item) {
      item = {
        id: `item-${state.turn ?? 0}-${state.sceneItems.length + 1}`,
        name, holder, location: null, spot: null, worn: true, status: 'present',
      };
      state.sceneItems.push(item);
    } else {
      item.holder = holder;
      item.location = null;
      item.spot = null;
      item.worn = true;
    }
  }
}

export function addCarried(state, holder, names) {
  for (const raw of names) {
    const name = norm(raw);
    if (!name) continue;
    let item = state.sceneItems.find((i) => i.status !== 'gone' && i.name === name);
    if (!item) {
      item = {
        id: `item-${state.turn ?? 0}-${state.sceneItems.length + 1}`,
        name, holder, location: null, spot: null, worn: false, status: 'present',
      };
      state.sceneItems.push(item);
    } else if (item.holder !== holder) {
      item.holder = holder;
      item.location = null;
      item.spot = null;
      item.worn = false;
    }
  }
}

export function removeCarried(state, holder, names) {
  for (const raw of names) {
    const item = state.sceneItems.find(
      (i) => i.status !== 'gone' && i.name === norm(raw) && i.holder === holder,
    );
    if (item) {
      item.holder = null;
      item.worn = false;
      item.location = state.location ?? null;
    }
  }
}
