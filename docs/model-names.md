# Model names: one decoded vehicle, each source's own name (added 28 November 2026)

The report decodes a VIN with NHTSA's vPIC and then looks up recalls, complaints, 5-Star ratings, fuel economy and
prices by make, model and year. vPIC's model name often differs from the name each source files the same vehicle
under, so matching on vPIC's name alone found nothing for some of the most common vehicles:

| VIN | vPIC decode | Source's name | Before |
| --- | --- | --- | --- |
| 1GCUYHEL5LZ149340 | 2020 Chevrolet Silverado, Series 1500 | NHTSA: SILVERADO 1500; dealers: Silverado 1500 | 0 recalls, 0 complaints, not rated; price from 32 cars |
| 1FTEX1EP4FFD06976 | 2015 Ford F-150, SuperCab | 5-Star ratings: F-150 SUPERCAB (also F-150 REGULAR CAB, F-150 SUPER CREW) | not rated |
| WZ1DB0G09TW077695 | 2026 Toyota Supra | EPA and dealers: GR Supra | no fuel economy; no comparable cars |
| WVWVE7CDXTW300824 | 2026 Volkswagen Golf GTI | EPA: GTI | no fuel economy |

## One resolution step (`lib/model-names.mjs`)

A source name is read as `[make words] + the decoded model name (in some spelling) + qualifiers`. Each qualifier is
classified by a small vocabulary that mirrors vPIC's own value names and judged against what the VIN gives:

| Dimension | Source words | VIN field |
| --- | --- | --- |
| cab | REGULAR CAB, SUPERCAB, QUAD CAB, DOUBLE CAB, CREW CAB, SUPER CREW, CREWMAX, MEGA CAB; rating codes PU/RC, PU/EC, PU/CC | BodyCabType, else a cab named in Series2, Series or Trim (two that disagree: unknown) |
| drive | 2WD, 4X2, 4WD, 4X4, AWD, FWD, RWD, 4MATIC, XDRIVE, QUATTRO, 4MOTION | DriveType, else one drive word in the series or trim ("GLE450 4MATIC") |
| powertrain | HYBRID, HEV, PLUG-IN HYBRID, PHEV, 4XE, ENERGI, EV, BEV, ELECTRIC, GAS, DIESEL | fuel type and ElectrificationLevel; a gasoline decode that says nothing about electrification may still be a hybrid (unknown), never an EV |
| body, doors | SEDAN, COUPE, CONVERTIBLE, HATCHBACK, WAGON, SUV; 2-DOOR, 4DR | BodyClass, Doors |
| weight series, duty | 1500, 2500, 3500 (all vehicles); 150, 250, 350 (trucks and vans only: on a car "GLE 350" is a model number); HD, SD | a weight number or ton rating in the model, series or trim; GVWR class (light up to class 2G, heavy from class 3) |
| generation | CLASSIC (Ram 1500 Classic) | assembly plant: Warren built the Classic, Sterling Heights the new truck (as lib/fueleconomy-match.mjs) |
| other words | anything else ("300" in C 300, "TRX", "POLICE INTERCEPTOR") | pinned only when the VIN's series or trim says that word |

Names and VIN text are compared as tokens split where letters meet digits, except vocabulary words: "GLE350" and
"GLE 350" line up, "4MATIC" stays one word. A part of a VIN word of two or more letters pins alone (GM's "2SS" is an
SS); a single character or a number pins only with the word's other parts around it: trim "Carrera 4S" pins "911
CARRERA 4S", not "911 CARRERA S" or "911 CARRERA 4"; "M40i" is not the "X4 M"; "350h" is "NX 350H", not "NX 350";
"C350e" still pins "C 350 E".

vPIC gives a trim the VIN does not pin as a list of the possible trims ("Carrera S / Carrera 4S", "LX, LXS",
"SX; X-Line SX"). Each trim of the list is resolved on its own: when all give the same names, those stand; when they
differ, the names of all of them are candidates and the trim is what the VIN does not give. A slash between single
characters ("R/T", "1/2 Ton") and "w/" are part of one trim.

Per source (NHTSA recalls, complaints, 5-Star ratings; EPA for renamed models; the price service by decoding listings):

- **exact**: every qualifier of the name is pinned by the VIN. The most specific names win, by dimensions and then by
  words ("SILVERADO 1500" over a plain "SILVERADO"; "911 CARRERA S" over "911 CARRERA" for a Carrera S); a name
  passed over is a **general** name, shown as related ("may or may not apply").
  Exception: a plain name passed over only for a weight series or duty stays exact when the year's list names no other
  weight series or duty of the model (no "SUBURBAN 2500": every SUBURBAN listed is a 1500).
- **version name**: a hybrid, plug-in or electric VIN and the one name of the year that states that powertrain: that
  name is the electric version even with words the VIN does not give ("F-150 (SUPER CREW) LIGHTNING BEV"), unless
  those words make another model of the make in vPIC's own model list: "COROLLA CROSS HYBRID" is not a Corolla hybrid.
- **candidates ("one of these")**: no exact name, but names that differ only in what the VIN does not say (cab, drive,
  powertrain, body, doors, weight series, NHTSA's early/later release, a trim vPIC gives as a list). The answer lists them with what is unknown;
  the count is unknown (`count: null`), never zero, and a rating is never "not rated" for that reason.
- **none**: the old behaviour (the decoded name, and the related-name search for recalls). When the year's list has
  nothing for the model, the names of the years either side are tried and used only when exact; the note then says
  nothing is listed under that name for the year.

A name with a word the VIN does not pin and the vocabulary does not know is never exact or a candidate. Names reached
only through the reviewed alias file are exact and say so.

### Reviewed aliases (`data-src/model-name-aliases.json`)

Only for renamed models, where no rule can work: Toyota Supra = GR Supra (2020 on), Toyota RAV4 Prime (PHEV) = RAV4
Prime = RAV4 Plug-In Hybrid = RAV4 PHEV (2021 on), Volkswagen Golf GTI = GTI. Each entry has the reason and the
evidence from the local copies; add one only with the same.

## Where it is used

- **Recalls** (`modelYearRecalls`): campaigns under every exact name, merged and tagged with `nhtsa_model`;
  `name_resolution` {match, decoded_model, source_names, rule, basis, note}; the note is shown in one line on the page.
  The exact names are never listed again as related; general names are related with `match: "general_name"`. With
  candidates, `count` is null, `exact_count` keeps the decoded-name count and `candidates` lists each name with its
  campaigns; the page says "If it is X: n campaigns".
- **Complaints** (`modelYearComplaints`): the same; complaints under a general name ("WRANGLER" for a Wrangler 4xe:
  owners of the version often file there) are given apart in `related_names` and `related_note`, never counted.
- **5-Star ratings** (`modelYearRatings`): the same, and the rated version that fits the VIN leads
  (`chooseRatingVariant`): `variant_match` is `exact`, `one_of` (fits, but the VIN does not give the cab, drive or
  powertrain that tells the versions apart; the note says whether they are all rated the same), `none_fit` (no
  version fits; NHTSA's first is shown and the note says so) or `only_version`.
- **Fuel economy** (`lib/epa.mjs`): the existing matcher already reads series, trim, drive and powertrain; when it
  finds nothing under the decoded name, the reviewed aliases are tried and the answer says "EPA lists the Supra as GR
  Supra".
- **Prices** (`lib/market.mjs marketForVehicle`, the one entry for the web route and any later REST route or MCP tool):
  the price service decodes every dealer listing's VIN with the same local decoder (cached per VIN descriptor,
  positions 1-8 and 10-11) and matches the decoded make, model and model year, preferring the VIN's own vPIC Series
  when 5 or more such cars are priced (note `other_series` otherwise). `match` says `vin_decoded` or `dealer_name`
  (the dealers' own model text, as before: older price service, or too few decoded matches).

`/api/vin/{vin}/recalls`, `/complaints`, `/safety`, MCP `lookup_recalls` and full reports resolve the names on the
decode with its checks applied (`sourceNamesFor`). The lists come from the local NHTSA copies only; when a copy is
missing or stale the lookups use the decoded name as before and say nothing more.

## Measured (5,000 VINs, 28 November 2026)

A fixed sample of 5,000 VINs from US dealer listings (private evaluation data, kept off the repository), looked up
offline on the storage server with main and with this branch against the same local NHTSA copies, network blocked
(a blocked live call is counted, never silently used). The rules were derived on the first 2,500 VINs; the figures
below are the other 2,500 (hold-out; 2,497 decode to a make, model and year), with the first half in brackets.

| Measure | main | this branch |
| --- | --- | --- |
| Recalls: campaigns under the exact name | 54.9% (1,372) [54.0%] | 68.4% (1,708) [68.3%] |
| Recalls: none under the exact name, but a longer or series name has campaigns | 13.9% (347) [14.0%] | 1.9% (47) [1.5%] |
| Recalls: "one of these" shown | 0 | 0.9% (22) [0.7%] |
| Complaints > 0 | 69.5% (1,736) [67.4%] | 82.9% (2,071) [81.8%] |
| Rated, model year 2011 on | 61.6% (1,516 of 2,463) [61.8%] | 88.3% (2,175) [88.1%]; "one of these" 1.0% |
| Fuel economy shown, light duty | 94.5% (2,173 of 2,299) [93.9%] | 94.5% (2,173) [94.0%] |
| Complaint name = NHTSA's own label for that VIN pattern (1,254 VINs whose pattern has 3+ complaints, one label for 60%+) | 81.1% | 97.0% [96.4%] |
| Price: comparables returned | 99.8% [99.7%] | 99.9% [99.9%] |
| Price: median comparables | 96 [100] | 147 [159] |
| Price: listings shown whose own VIN decodes to the same make and model | 96.4% | 100.0% |
| Price: same vPIC series, where both are known | 81.1% | 100.0% |

Fuel economy barely moves: the EPA matcher already read series, trim, drive and powertrain; the aliases add the
renamed models (GR Supra, GTI). The remaining complaint-label differences are mostly owners filing a hybrid, 4xe or
4MATIC under the plain name (the branch then shows the plain name's complaints apart, as related).

Prices, two ways tried: (a) resolve the decoded vehicle to the dealers' model text at query time: comparables 99.4%,
median 40, 91.9% the same make and model: worse than main; (b) decode every listing's VIN at build time (54,487 VIN
descriptors, 5.7 minutes, 99.4% of 1.75 million cars decoded): the figures above. (b) is what the branch does.

The four VINs of the defect report: the Silverado 1500 has 12 recall campaigns, 763 complaints and the rating of a
crew cab 4WD (was 0, 0, not rated), and 96 comparable cars locally, 1,946 nationally (was 30); the 2015 F-150
SuperCab is rated as F-150 SUPERCAB; the Supra's fuel economy and 14 comparables come under GR Supra; the GTI's fuel
economy under GTI.

Hand check: 30 changed answers drawn at random from the hold-out, judged one by one for wrong promotions, three times.
The first draw found 1 (a Porsche 911 whose trim vPIC gives as "Carrera S / Carrera 4S" got the base Carrera's and
Carrera 4's names as exact); the trim-list and word rules above fixed it and 29 other answers of the same kind. The
second draw found 1 (a 2027 Corolla hybrid sedan took the year's only hybrid name, COROLLA CROSS HYBRID); the vPIC
model check fixed it (3 answers). The third draw, on the final code, found 0.

Still missing after the change (hold-out): model year 2027 cars NHTSA has no complaints or ratings for yet (Equinox,
Traverse, Acadia, Sentra, CX-5, Civic, K4); heavy-duty trucks and vans EPA does not rate and NHTSA rarely does
(F-250, F-350, F-550, Transit, Ram 3500); names shorter than vPIC's (NHTSA's plain PROMASTER for a Promaster 2500,
NAVIGATOR for a Navigator L: shown as related, not as exact); BMW's 2025-2026 X3 under EPA's new names.
