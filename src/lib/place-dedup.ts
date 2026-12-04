// ONE VENUE IS ONE PIN, in one definition.
//
// Pure and client-safe, and deliberately a decision over rows rather than a
// query: the server action reaches it through requireUser()'s client and
// scripts/seed-places.ts reaches it through the service-role client, and those
// two cannot share a query but must share a RULE. A seed that logs several
// venues in one city is the most likely thing to hit this, so a second
// implementation living in the seed is exactly the duplicate problem again.
//
// Why it exists at all: logging a catalog venue that is already logged must add
// a visit to it, not clone it. Two rows for one building double-count a
// catalog's denominator, put two pins on one spot, and split a visit history
// that only makes sense whole. American Family Field was logged twice before
// this existed.

/** The three columns places.locality_key is generated from. */
export interface LocalityParts {
  locality_name: string | null;
  admin_region: string | null;
  country_code: string | null;
}

/** The columns a candidate row must carry to be judged. */
export interface DuplicateCandidate extends LocalityParts {
  id: string;
  name: string;
  catalog_item_id: string | null;
}

/** The shape of what is about to be logged. */
export interface DuplicateInput extends LocalityParts {
  name: string;
  catalog_item_id: string | null;
}

/**
 * The select list every caller reads candidates with, the app and the seeds
 * alike, so no read can drop a locality part. Callers cast the rows to
 * DuplicateCandidate, which a type check cannot see through: a select that
 * forgot admin_region would hand the rule undefined, which reads as "no
 * region", and Springfield, Illinois would be Springfield, Missouri again.
 */
export const DEDUP_CANDIDATE_COLUMNS =
  "id,name,catalog_item_id,locality_name,admin_region,country_code";

function norm(value: string | null): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The locality a place is in, as one string, or null when it has none.
 *
 * The same three parts in the same order as the generated places.locality_key
 * (city, region, country), and for any ordinary value the same string:
 * "green bay|wisconsin|US". The one deliberate difference is that runs of
 * whitespace collapse, as they always did in this rule, because a geocoder is
 * not consistent about spacing any more than about case.
 *
 * Built here from the three columns, on BOTH sides of every comparison, and
 * never compared with the stored column. The log flow has no stored key to
 * read (the row it is judging does not exist yet), and comparing a key built
 * here with one Postgres built would let two implementations of lower() decide
 * whether two places are one. They do not agree on every letter.
 *
 * A missing region or country is an empty part, not a void key, as in the
 * column: "austin||" is a locality. A missing city is no locality at all.
 */
export function localityKey(place: LocalityParts): string | null {
  const city = norm(place.locality_name);
  if (city === "") return null;
  return `${city}|${norm(place.admin_region)}|${norm(place.country_code).toUpperCase()}`;
}

/**
 * Whether two places are in the same locality. THE comparison: logging
 * (findDuplicate, rule 2) and renaming (findRenameConflict) both ask it here,
 * so they cannot answer differently again.
 *
 * They did. Logging compared the city name alone while renaming compared the
 * whole key, so "Springfield" logged in Missouri would have become a visit to
 * "Springfield" in Illinois, a Missouri visit on an Illinois pin. Anything new
 * that needs "same locality?" calls this rather than comparing parts itself.
 *
 * No locality on either side is never the same locality. Two places that each
 * have no city are not thereby in the same one.
 */
export function sameLocality(a: LocalityParts, b: LocalityParts): boolean {
  const key = localityKey(a);
  return key !== null && key === localityKey(b);
}

/**
 * The id of the place this input would duplicate, or null.
 *
 * Two rules, in order:
 *
 *   1. A CATALOG ITEM IS AN IDENTITY. Same catalog_item_id is the same
 *      building, whatever either row happens to be named: a venue renamed by a
 *      sponsor is still the venue you have been to.
 *
 *   2. Otherwise, SAME NAME IN THE SAME LOCALITY, where the locality is city,
 *      region, and country (sameLocality). That is the best available answer
 *      for a geocoded pick, where there is no stable id: "Green Bay" logged
 *      twice in Green Bay, Wisconsin is one place, and "Springfield" in
 *      Illinois and in Missouri are two. Compared case and
 *      whitespace-insensitively, because a geocoder is not consistent about
 *      either.
 *
 * A place with NO LOCALITY never matches under rule 2. "No locality" is not a
 * locality two things can share, and two unlocated places called "Home" are not
 * evidence of anything. A catalog row is also never matched by rule 2, so a
 * hand-typed "Fenway Park" does not silently absorb into the tracked venue: the
 * catalog link is a claim the user made by picking it.
 */
export function findDuplicate(
  candidates: readonly DuplicateCandidate[],
  input: DuplicateInput,
): string | null {
  // TWO NULLS ARE NOT A MATCH, and that is stated rather than implied. The
  // first version guarded this branch with a truthy check, which excluded null
  // correctly but by accident: an auditor looking for the null-comparison bug
  // had to reason out that the guard was doing double duty. The equivalent
  // mistake in SQL is real and was made in this feature's own verification
  // query, where `partition by catalog_item_id` grouped every non-catalog place
  // together (PARTITION BY treats NULLs as equal, unlike `=`), so eleven
  // unrelated places each reported ten others "sharing their venue".
  //
  // If two places both have no catalog item, that is not evidence they are the
  // same building. It means neither is a tracked venue, and the name and
  // locality rule below is what decides.
  const catalogId = input.catalog_item_id ?? null;
  if (catalogId !== null) {
    const hit = candidates.find((c) => (c.catalog_item_id ?? null) === catalogId);
    return hit?.id ?? null;
  }

  // sameLocality is false whenever either side has no locality, which is the
  // no-locality rule above.
  const name = norm(input.name);
  const hit = candidates.find(
    (c) =>
      (c.catalog_item_id ?? null) === null &&
      norm(c.name) === name &&
      sameLocality(c, input),
  );
  return hit?.id ?? null;
}

/** The columns a neighbour must carry for the rename check. */
export interface RenameCandidate extends LocalityParts {
  id: string;
  name: string;
}

/**
 * The other place a RENAME would collide with, or null.
 *
 * Renaming is the way left to make a duplicate after findDuplicate has refused
 * to create one: rename a second place in Green Bay to the name of the first
 * and the list holds two rows for one venue. The rename action refuses that and
 * points at the existing place. It never merges, because moving one place's
 * visit history onto another is a decision, not a side effect of fixing a name.
 *
 * Same locality is sameLocality, the comparison rule 2 of findDuplicate makes,
 * so a name logging would fold into an existing place is exactly a name
 * renaming refuses. With no locality there is no conflict, for the reason rule
 * 2 gives (normal for a stadium or a park). Names compare case and
 * whitespace-insensitively. Catalog rows are NOT exempt here, unlike rule 2:
 * this refuses rather than absorbs, so there is nothing for a catalog link to
 * protect.
 */
export function findRenameConflict(
  candidates: readonly RenameCandidate[],
  place: { id: string } & LocalityParts,
  name: string,
): RenameCandidate | null {
  const wanted = norm(name);
  return (
    candidates.find(
      (c) => c.id !== place.id && norm(c.name) === wanted && sameLocality(c, place),
    ) ?? null
  );
}
