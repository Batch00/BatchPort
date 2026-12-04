// Assert the /places grouping rule, and the dedup and rename rules beside it
// (lib/place-dedup.ts).
//
// Run with: npm run check-place-groups
//
// Pure: no database, no dev server, no network. The fixture leads with the three
// places actually logged during phase 1, because those are what the rule was
// written against and what the first review looked at.

import {
  findDuplicate,
  findRenameConflict,
  localityKey,
  sameLocality,
  type DuplicateCandidate,
  type DuplicateInput,
  type LocalityParts,
  type RenameCandidate,
} from "../src/lib/place-dedup";
import {
  buildPlaceList,
  countPlaces,
  DEFAULT_PLACE_FILTERS,
  DEFAULT_PLACE_SORT,
  isUpcomingOnly,
  localityLabel,
  rowDate,
  shortLocalityLabel,
  type PlaceListEntry,
} from "../src/lib/place-groups";
import type { PlaceListRow } from "../src/lib/types";

let failures = 0;
function check(label: string, ok: boolean, detail?: string) {
  if (ok) {
    console.log(`  ok    ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? `\n          ${detail}` : ""}`);
  }
}

function place(p: Partial<PlaceListRow> & { id: string; name: string }): PlaceListRow {
  return {
    user_id: "u",
    place_type: "stadium",
    lat: 0,
    lng: 0,
    country_code: "US",
    admin_region: "Wisconsin",
    locality_name: null,
    locality_key: null,
    catalog_item_id: null,
    notes: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    visit_count: 1,
    first_visit_date: null,
    latest_visit_date: null,
    latest_visit_to_date: null,
    latest_visit_to_date_occasion_id: null,
    visit_count_to_date: 0,
    first_occasion_slug: null,
    first_occasion_label: null,
    first_occasion_icon: null,
    first_occasion_color: null,
    ...p,
  } as PlaceListRow;
}

const GB = "green bay|wisconsin|US";
const MKE = "milwaukee|wisconsin|US";

// The three real rows.
const lambeau = place({
  id: "lambeau", name: "Lambeau Field", locality_name: "Green Bay", locality_key: GB,
  catalog_item_id: "c1", first_visit_date: "2026-09-06", latest_visit_date: "2026-09-06",
  first_occasion_slug: "game", first_occasion_label: "Game",
});
const greenBay = place({
  id: "greenbay", name: "Green Bay", place_type: "city", locality_name: "Green Bay",
  locality_key: GB, first_visit_date: "2026-09-06", latest_visit_date: "2026-09-06",
});
const amFam = place({
  id: "amfam", name: "American Family Field", locality_name: "Milwaukee", locality_key: MKE,
  catalog_item_id: "c2", first_visit_date: "2026-08-29", latest_visit_date: "2026-08-29",
  first_occasion_slug: "game", first_occasion_label: "Game",
});

const shape = (entries: PlaceListEntry[]) =>
  entries
    .map((e) => (e.kind === "group" ? `[${e.label}: ${e.places.map((p) => p.name).join(", ")}]` : e.place.name))
    .join(" | ");

console.log("\nthe three real rows");
{
  const out = buildPlaceList([lambeau, greenBay, amFam], DEFAULT_PLACE_FILTERS, "first-visit");
  check(
    "Green Bay groups, American Family Field is bare",
    // Same first_visit_date, so the within-group tiebreak is alphabetical.
    shape(out) === "[Green Bay, Wisconsin: Green Bay, Lambeau Field] | American Family Field",
    shape(out),
  );
  check("one flat sequence, two entries", out.length === 2);
  check("three places across it", countPlaces(out) === 3);
  check("group first, by date desc", out[0].kind === "group");
}

console.log("\nthe rule");
{
  // A locality with one place is a bare row, not a group of one.
  const out = buildPlaceList([amFam, lambeau], DEFAULT_PLACE_FILTERS, "first-visit");
  check("a lone locality does not get a header", out.every((e) => e.kind === "place"), shape(out));
}
{
  // Null locality never groups with another null locality.
  const a = place({ id: "a", name: "A", first_visit_date: "2026-05-01" });
  const b = place({ id: "b", name: "B", first_visit_date: "2026-04-01" });
  const out = buildPlaceList([a, b], DEFAULT_PLACE_FILTERS, "first-visit");
  check("two null-locality places are two bare rows", out.length === 2 && out.every((e) => e.kind === "place"), shape(out));
}
{
  // A group sorts on its EARLIEST first visit, so a new venue in an old city
  // does not jump the city to the top.
  const old1 = place({ id: "o1", name: "Old One", locality_name: "Oldtown", locality_key: "oldtown||US", first_visit_date: "2019-01-01" });
  const old2 = place({ id: "o2", name: "Old Two", locality_name: "Oldtown", locality_key: "oldtown||US", first_visit_date: "2026-12-01" });
  const recent = place({ id: "r", name: "Recent", first_visit_date: "2026-06-01" });
  const out = buildPlaceList([old1, old2, recent], DEFAULT_PLACE_FILTERS, "first-visit");
  check("group sorts on earliest, not latest", out[0].kind === "place" && out[0].place.name === "Recent", shape(out));
}
{
  // Zero-visit places sort last rather than first.
  const none = place({ id: "n", name: "No Visits", visit_count: 0, first_visit_date: null });
  const out = buildPlaceList([none, amFam], DEFAULT_PLACE_FILTERS, "first-visit");
  check("a zero-visit place sorts last", out[out.length - 1].kind === "place" && (out[out.length - 1] as { place: PlaceListRow }).place.id === "n", shape(out));
}

console.log("\nfilters, applied before grouping");
{
  const out = buildPlaceList([lambeau, greenBay, amFam], { ...DEFAULT_PLACE_FILTERS, placeType: "city" }, "first-visit");
  check("filtering a group to one leaves a bare row", shape(out) === "Green Bay", shape(out));
}
{
  const out = buildPlaceList([lambeau, greenBay, amFam], { ...DEFAULT_PLACE_FILTERS, occasion: "game" }, "first-visit");
  check("occasion filter matches the FIRST visit", shape(out) === "Lambeau Field | American Family Field", shape(out));
}
{
  const out = buildPlaceList([lambeau, greenBay, amFam], { ...DEFAULT_PLACE_FILTERS, placeType: "park" }, "first-visit");
  check("a filter matching nothing yields nothing", out.length === 0);
}

console.log("\nsort by name");
{
  const out = buildPlaceList([lambeau, greenBay, amFam], DEFAULT_PLACE_FILTERS, "name");
  check(
    "groups sort by locality label, bare rows by name",
    shape(out) === "American Family Field | [Green Bay, Wisconsin: Green Bay, Lambeau Field]",
    shape(out),
  );
}

console.log("\nmost recent, the default sort");
{
  check("Most recent is the default", DEFAULT_PLACE_SORT === "recent");

  // American Family Field with three visits: two in the past and one booked
  // for after today. Its recent date is the latest visit TO DATE, never the
  // future one, and its first-visit date is still the first.
  const amFam3 = place({
    id: "amfam3", name: "American Family Field", locality_name: "Milwaukee", locality_key: MKE,
    catalog_item_id: "c2", visit_count: 3,
    first_visit_date: "2025-05-10", latest_visit_date: "2026-11-02",
    latest_visit_to_date: "2026-08-29",
    first_occasion_slug: "game", first_occasion_label: "Game",
  });
  check("three visits: Most recent shows the latest visit to date",
    rowDate(amFam3, "recent").date === "2026-08-29" && !rowDate(amFam3, "recent").upcoming,
    JSON.stringify(rowDate(amFam3, "recent")));
  check("three visits: First visit still shows the first visit",
    rowDate(amFam3, "first-visit").date === "2025-05-10",
    JSON.stringify(rowDate(amFam3, "first-visit")));
  check("past AND future visits is not upcoming", !isUpcomingOnly(amFam3));

  // A place whose only visit is after today.
  const booked = place({
    id: "booked", name: "Soldier Field", locality_name: "Chicago", locality_key: "chicago|illinois|US",
    visit_count: 1, first_visit_date: "2026-12-06", latest_visit_date: "2026-12-06",
    latest_visit_to_date: null,
  });
  check("a future-only place is upcoming", isUpcomingOnly(booked));
  check("it shows its date as Upcoming under Most recent",
    rowDate(booked, "recent").upcoming && rowDate(booked, "recent").date === "2026-12-06");
  check("and under First visit", rowDate(booked, "first-visit").upcoming);

  const lambeauR = { ...lambeau, latest_visit_to_date: "2026-09-06" };
  const greenBayR = { ...greenBay, latest_visit_to_date: "2026-09-06" };
  const none = place({ id: "none", name: "No Visits", visit_count: 0 });
  const out = buildPlaceList([amFam3, none, lambeauR, booked, greenBayR]);
  check(
    "upcoming on top, then latest to date, then no visits",
    shape(out) === "Soldier Field | [Green Bay, Wisconsin: Green Bay, Lambeau Field] | American Family Field | No Visits",
    shape(out),
  );

  // Two upcoming places: the sooner one first.
  const sooner = { ...booked, id: "sooner", name: "Sooner", locality_key: null, first_visit_date: "2026-10-20" };
  const upOut = buildPlaceList([booked, sooner]);
  check("two upcoming places: soonest first", shape(upOut) === "Sooner | Soldier Field", shape(upOut));
}
{
  // A group sorts on its MOST RECENTLY visited member under Most recent, and
  // still on its EARLIEST under First visit. Oldtown was first visited in 2019
  // and revisited last month; Recent was first and last visited in June.
  const old1 = place({ id: "o1", name: "Old One", locality_name: "Oldtown", locality_key: "oldtown||US",
    first_visit_date: "2019-01-01", latest_visit_to_date: "2026-09-20" });
  const old2 = place({ id: "o2", name: "Old Two", locality_name: "Oldtown", locality_key: "oldtown||US",
    first_visit_date: "2020-01-01", latest_visit_to_date: "2020-01-01" });
  const recent = place({ id: "r", name: "Recent", first_visit_date: "2026-06-01", latest_visit_to_date: "2026-06-01" });
  const byRecent = buildPlaceList([old1, old2, recent], DEFAULT_PLACE_FILTERS, "recent");
  check("Most recent: a revisited group rises above a newer bare row",
    byRecent[0].kind === "group", shape(byRecent));
  check("Most recent: members ordered by their own latest visit",
    byRecent[0].kind === "group" && byRecent[0].places.map((p) => p.id).join(",") === "o1,o2", shape(byRecent));
  const byFirst = buildPlaceList([old1, old2, recent], DEFAULT_PLACE_FILTERS, "first-visit");
  check("First visit: the same group stays below, on its earliest member",
    byFirst[0].kind === "place", shape(byFirst));
}
{
  // An upcoming member does not lift its group: it has not been visited.
  const visited = place({ id: "v", name: "Visited", locality_name: "Town", locality_key: "town||US",
    visit_count: 1, first_visit_date: "2024-01-01", latest_visit_to_date: "2024-01-01" });
  const future = place({ id: "f", name: "Future", locality_name: "Town", locality_key: "town||US",
    visit_count: 1, first_visit_date: "2026-12-01", latest_visit_to_date: null });
  const middle = place({ id: "m", name: "Middle", first_visit_date: "2025-06-01", latest_visit_to_date: "2025-06-01" });
  const out = buildPlaceList([visited, future, middle], DEFAULT_PLACE_FILTERS, "recent");
  check("an upcoming member does not lift its group", out[0].kind === "place" && out[0].place.id === "m", shape(out));
  check("inside the group, the upcoming member still leads",
    out[1].kind === "group" && out[1].places[0].id === "f", shape(out));
}

console.log("\nlabels");
{
  check("locality label joins city and region", localityLabel(lambeau) === "Green Bay, Wisconsin");
  const noRegion = place({ id: "x", name: "X", locality_name: "Solo", admin_region: null, locality_key: "solo||US" });
  check("a missing region does not leave a trailing comma", localityLabel(noRegion) === "Solo");
}

// The SHORT label is what a BARE ROW puts on its metadata line, beside a date
// and an occasion. It exists because a bare row sitting under a group was
// reading as a member of that group, with only an indent to say otherwise.
console.log("\nshort locality label, for bare rows");
{
  check(
    "abbreviates the state, from the sourced Census postal codes",
    shortLocalityLabel(amFam) === "Milwaukee, WI",
    shortLocalityLabel(amFam),
  );
  check(
    "a city does not repeat its own name, but keeps the region",
    shortLocalityLabel(greenBay) === "WI",
    shortLocalityLabel(greenBay),
  );
  const park = place({
    id: "p",
    name: "Rocky Mountain National Park",
    place_type: "park",
    locality_name: null,
    admin_region: "Colorado",
    locality_key: null,
  });
  check(
    "no locality adds nothing at all, which is right for a park",
    shortLocalityLabel(park) === "",
    JSON.stringify(shortLocalityLabel(park)),
  );
  const canadian = place({
    id: "c",
    name: "Rogers Centre",
    locality_name: "Toronto",
    admin_region: "Ontario",
    locality_key: "toronto|ontario|CA",
  });
  check(
    "a province with no postal code falls back to its full name",
    shortLocalityLabel(canadian) === "Toronto, Ontario",
    shortLocalityLabel(canadian),
  );
  const noShortRegion = place({
    id: "n",
    name: "Somewhere",
    locality_name: "Tiny Town",
    admin_region: null,
    locality_key: "tiny town||US",
  });
  check(
    "a missing region does not leave a trailing comma",
    shortLocalityLabel(noShortRegion) === "Tiny Town",
    shortLocalityLabel(noShortRegion),
  );
}

// --- the dedup rule ---------------------------------------------------------
//
// ONE VENUE IS ONE PIN, and the null cases are the ones that bite. Two places
// that each have NO catalog item are not thereby the same building. That is the
// SQL `partition by catalog_item_id` mistake transplanted into TypeScript
// (PARTITION BY groups NULLs together, unlike `=`), and it would make every
// geocoded place a duplicate of every other one, with only the name check
// standing in the way.
//
// A locality is three parts (city, region, country), so every fixture carries
// all three. These two fill in Wisconsin, US, as place() does above, unless a
// case says otherwise; the cases that are ABOUT the region or the country spell
// both out.

type LocalityDefaults = Partial<Pick<LocalityParts, "admin_region" | "country_code">>;

function candidate(
  c: Omit<DuplicateCandidate, "admin_region" | "country_code"> & LocalityDefaults,
): DuplicateCandidate {
  return { admin_region: "Wisconsin", country_code: "US", ...c };
}

function input(
  i: Omit<DuplicateInput, "admin_region" | "country_code"> & LocalityDefaults,
): DuplicateInput {
  return { admin_region: "Wisconsin", country_code: "US", ...i };
}

console.log("\ndedup: null catalog items");
{
  const candidates: DuplicateCandidate[] = [
    candidate({ id: "a", name: "Green Bay", locality_name: "Green Bay", catalog_item_id: null }),
    candidate({ id: "b", name: "Madison", locality_name: "Madison", catalog_item_id: null }),
    candidate({ id: "c", name: "Lambeau Field", locality_name: "Green Bay", catalog_item_id: "cat-1" }),
  ];
  check(
    "two null catalog items with different names do not match",
    findDuplicate(
      candidates,
      input({ name: "Appleton", locality_name: "Appleton", catalog_item_id: null }),
    ) === null,
  );
  check(
    "a null catalog item matches on name plus locality, case-insensitively",
    findDuplicate(
      candidates,
      input({ name: "green bay", locality_name: "GREEN BAY", catalog_item_id: null }),
    ) === "a",
  );
  check(
    "the same name in a different locality does not match",
    findDuplicate(
      candidates,
      input({ name: "Madison", locality_name: "Madison, Indiana", catalog_item_id: null }),
    ) === null,
  );
  check(
    "no locality never matches, even with an identical name",
    findDuplicate(
      [candidate({ id: "z", name: "Home", locality_name: null, catalog_item_id: null })],
      input({ name: "Home", locality_name: null, catalog_item_id: null }),
    ) === null,
  );
  check(
    "a null-catalog input never absorbs into a catalog row",
    findDuplicate(
      candidates,
      input({ name: "Lambeau Field", locality_name: "Green Bay", catalog_item_id: null }),
    ) === null,
  );
}

console.log("\ndedup: catalog items");
{
  const candidates: DuplicateCandidate[] = [
    candidate({
      id: "a",
      name: "American Family Field",
      locality_name: "Milwaukee",
      catalog_item_id: "cat-1",
    }),
    candidate({ id: "b", name: "Green Bay", locality_name: "Green Bay", catalog_item_id: null }),
  ];
  check(
    "the same catalog item matches whatever the name says",
    findDuplicate(
      candidates,
      input({ name: "Miller Park", locality_name: "Milwaukee", catalog_item_id: "cat-1" }),
    ) === "a",
  );
  check(
    "a different catalog item does not match",
    findDuplicate(
      candidates,
      input({ name: "American Family Field", locality_name: "Milwaukee", catalog_item_id: "cat-2" }),
    ) === null,
  );
  check(
    "a catalog input never falls back to the name rule",
    findDuplicate(
      candidates,
      input({ name: "Green Bay", locality_name: "Green Bay", catalog_item_id: "cat-9" }),
    ) === null,
  );
  check(
    "candidate order decides which duplicate wins, so callers order oldest first",
    findDuplicate(
      [
        candidate({ id: "older", name: "X", locality_name: "Y", catalog_item_id: "cat-1" }),
        candidate({ id: "newer", name: "X", locality_name: "Y", catalog_item_id: "cat-1" }),
      ],
      input({ name: "X", locality_name: "Y", catalog_item_id: "cat-1" }),
    ) === "older",
  );
}

// --- the locality is city, region, and country -------------------------------
//
// Rule 2 used to compare the city name alone, so a place logged in Springfield,
// Missouri became a visit to the same-named place in Springfield, Illinois. Two
// places with the same name in different states must never merge. Each negative
// case has a positive control beside it, or a rule that never matches at all
// would pass it.

console.log("\ndedup: the locality is city, region, and country");
{
  const illinois: DuplicateCandidate[] = [
    candidate({
      id: "il",
      name: "Springfield",
      locality_name: "Springfield",
      admin_region: "Illinois",
      country_code: "US",
      catalog_item_id: null,
    }),
  ];
  check(
    "the same name in a same-named city in another state does not match (Springfield, IL vs MO)",
    findDuplicate(
      illinois,
      input({
        name: "Springfield",
        locality_name: "Springfield",
        admin_region: "Missouri",
        country_code: "US",
        catalog_item_id: null,
      }),
    ) === null,
  );
  check(
    "control: the same name in the same city and state matches",
    findDuplicate(
      illinois,
      input({
        name: "Springfield",
        locality_name: "Springfield",
        admin_region: "Illinois",
        country_code: "US",
        catalog_item_id: null,
      }),
    ) === "il",
  );
  check(
    "region and country compare case- and whitespace-insensitively, like the name",
    findDuplicate(
      illinois,
      input({
        name: "springfield",
        locality_name: " springfield ",
        admin_region: "  ILLINOIS",
        country_code: "us",
        catalog_item_id: null,
      }),
    ) === "il",
  );

  const noRegion: DuplicateCandidate[] = [
    candidate({
      id: "us",
      name: "Springfield",
      locality_name: "Springfield",
      admin_region: null,
      country_code: "US",
      catalog_item_id: null,
    }),
  ];
  check(
    "with no region on either side, the country still separates (US vs AU)",
    findDuplicate(
      noRegion,
      input({
        name: "Springfield",
        locality_name: "Springfield",
        admin_region: null,
        country_code: "AU",
        catalog_item_id: null,
      }),
    ) === null,
  );
  check(
    "control: a missing region is an empty part, not a void key, so the same country matches",
    findDuplicate(
      noRegion,
      input({
        name: "Springfield",
        locality_name: "Springfield",
        admin_region: null,
        country_code: "US",
        catalog_item_id: null,
      }),
    ) === "us",
  );

  // The key is the stored column's format, so a key in a log line or a SQL
  // probe reads the same as one built here.
  const key = localityKey({ locality_name: " Green Bay ", admin_region: "Wisconsin", country_code: "us" });
  check(
    "the key has places.locality_key's format for an ordinary value",
    key === "green bay|wisconsin|US",
    String(key),
  );
  check(
    "a missing region and country leave empty parts, as in the column",
    localityKey({ locality_name: "Austin", admin_region: null, country_code: null }) === "austin||",
  );
  check(
    "no city is no locality, null or blank",
    localityKey({ locality_name: null, admin_region: "Texas", country_code: "US" }) === null &&
      localityKey({ locality_name: "   ", admin_region: "Texas", country_code: "US" }) === null,
  );
}

// --- renaming ---------------------------------------------------------------
//
// A rename that lands on a name the user already has in the same locality is
// refused, never merged. The rule is findRenameConflict, and its locality test
// is the SAME sameLocality call rule 2 makes.

console.log("\nrename: conflicts");
{
  const wi = { admin_region: "Wisconsin", country_code: "US" };
  const neighbours: RenameCandidate[] = [
    { id: "a", name: "Lambeau Field", locality_name: "Green Bay", ...wi },
    { id: "b", name: "Titletown", locality_name: "Green Bay", ...wi },
    { id: "d", name: "Yellowstone", locality_name: null, admin_region: null, country_code: "US" },
  ];
  const titletown = { id: "b", locality_name: "Green Bay", ...wi };
  check(
    "renaming onto another place's name in the same locality conflicts, case-insensitively",
    findRenameConflict(neighbours, titletown, "lambeau  FIELD ")?.id === "a",
  );
  check(
    "the place being renamed never conflicts with itself",
    findRenameConflict(neighbours, { id: "a", locality_name: "Green Bay", ...wi }, "LAMBEAU FIELD") ===
      null,
  );
  check(
    "a new name nobody has is fine",
    findRenameConflict(neighbours, titletown, "Titletown District") === null,
  );
  check(
    "with no locality there is no conflict, whatever the name",
    findRenameConflict(
      neighbours,
      { id: "x", locality_name: null, admin_region: null, country_code: "US" },
      "Yellowstone",
    ) === null,
  );
  check(
    "a catalog row is not exempt: renaming refuses, so there is nothing to protect",
    findRenameConflict(
      [{ id: "cat", name: "Lambeau Field", locality_name: "Green Bay", ...wi }],
      titletown,
      "Lambeau Field",
    )?.id === "cat",
  );
  check(
    "Springfield, MO does not conflict with Springfield, IL",
    findRenameConflict(
      [
        {
          id: "il",
          name: "Springfield",
          locality_name: "Springfield",
          admin_region: "Illinois",
          country_code: "US",
        },
      ],
      { id: "mo", locality_name: "Springfield", admin_region: "Missouri", country_code: "US" },
      "Springfield",
    ) === null,
  );
}

// --- logging and renaming cannot disagree ------------------------------------
//
// The two rules drifted once: logging compared the city alone while renaming
// compared the whole key. Each pair below is put to both rules with the same
// name, and both must give sameLocality's answer.

console.log("\nlogging and renaming agree on every locality pair");
{
  const pairs: { label: string; a: LocalityParts; b: LocalityParts; same: boolean }[] = [
    {
      label: "identical",
      a: { locality_name: "Green Bay", admin_region: "Wisconsin", country_code: "US" },
      b: { locality_name: "Green Bay", admin_region: "Wisconsin", country_code: "US" },
      same: true,
    },
    {
      label: "case and spacing only",
      a: { locality_name: "Green Bay", admin_region: "Wisconsin", country_code: "US" },
      b: { locality_name: " green  bay", admin_region: "WISCONSIN ", country_code: "us" },
      same: true,
    },
    {
      label: "another state",
      a: { locality_name: "Springfield", admin_region: "Illinois", country_code: "US" },
      b: { locality_name: "Springfield", admin_region: "Missouri", country_code: "US" },
      same: false,
    },
    {
      label: "another country",
      a: { locality_name: "Springfield", admin_region: null, country_code: "US" },
      b: { locality_name: "Springfield", admin_region: null, country_code: "AU" },
      same: false,
    },
    {
      label: "a region on one side only",
      a: { locality_name: "Green Bay", admin_region: "Wisconsin", country_code: "US" },
      b: { locality_name: "Green Bay", admin_region: null, country_code: "US" },
      same: false,
    },
    {
      label: "no city on either side",
      a: { locality_name: null, admin_region: "Wyoming", country_code: "US" },
      b: { locality_name: null, admin_region: "Wyoming", country_code: "US" },
      same: false,
    },
  ];
  for (const { label, a, b, same } of pairs) {
    const logged =
      findDuplicate(
        [{ id: "a", name: "Somewhere", catalog_item_id: null, ...a }],
        { name: "Somewhere", catalog_item_id: null, ...b },
      ) !== null;
    const renamed =
      findRenameConflict([{ id: "a", name: "Somewhere", ...a }], { id: "b", ...b }, "Somewhere") !==
      null;
    check(
      `${label}: ${same ? "same" : "different"} locality to both rules`,
      sameLocality(a, b) === same && logged === same && renamed === same,
      `sameLocality ${sameLocality(a, b)}, logging ${logged}, renaming ${renamed}`,
    );
  }
}

console.log(`\n${failures === 0 ? "check-place-groups: all passed" : `check-place-groups: ${failures} FAILED`}`);
if (failures) process.exit(1);
