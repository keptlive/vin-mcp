# Model names: one decoded vehicle, each source's own name (added 28 November 2026)

The report decodes a VIN with NHTSA's vPIC and then looks up recalls, complaints, 5-Star ratings, fuel economy and
prices by make, model and year. vPIC's model name often differs from the name each source files the same vehicle
under, so matching on vPIC's name alone found nothing for some of the most common vehicles:

| Vehicle (VIN) | vPIC decode | Source's name | Before |
| --- | --- | --- | --- |
| 2020 Silverado 1500 crew cab 4WD (dealer listing 1GCUYAEF2LZ114448) | 2020 Chevrolet Silverado, Series 1500 | NHTSA: SILVERADO 1500; dealers: Silverado 1500 | 0 recalls, 0 complaints, not rated |
| 2015 F-150 SuperCab (1FTEX1EP4FFD06976, mcp.vin's examples page) | 2015 Ford F-150, SuperCab | 5-Star ratings: F-150 SUPERCAB (also F-150 REGULAR CAB, F-150 SUPER CREW) | not rated |
| 2026 Supra (dealer listing WZ1DB0G01TW072071) | 2026 Toyota Supra | EPA and dealers: GR Supra | no fuel economy; no comparable cars |
| 2026 Golf GTI (dealer listing WVW3E7CD0TW243024) | 2026 Volkswagen Golf GTI | EPA: GTI | no fuel economy |

## One resolution step (`lib/model-names.mjs`)

A source name is read as `[make words] + the decoded model name (in some spelling) + qualifiers`. Each qualifier is
classified by a small vocabulary that mirrors vPIC's own value names and judged against what the VIN gives:

| Dimension | Source words | VIN field |
| --- | --- | --- |
| cab | REGULAR CAB, SUPERCAB, QUAD CAB, DOUBLE CAB, CREW CAB, SUPER CREW, CREWMAX, MEGA CAB; rating codes PU/RC, PU/EC, PU/CC and the cab word beside them ("Regular PU/RC", "Quad PU/EC") | BodyCabType, else a cab named in Series2, Series or Trim (two that disagree: unknown) |
| length | L, EL, XL, MAX, ESV, LWB, EXT | the model or trim ("Navigator L", "Expedition MAX") |
| drive | 2WD, 4X2, 4WD, 4X4, AWD, FWD, RWD, 4MATIC, XDRIVE, QUATTRO, 4MOTION | DriveType, else one drive word in the series or trim ("GLE450 4MATIC") |
| powertrain | HYBRID, HEV, PLUG-IN HYBRID, PHEV, 4XE, ENERGI, EV, BEV, ELECTRIC, GAS, DIESEL | fuel type and ElectrificationLevel; a gasoline decode that says nothing about electrification may still be a hybrid (unknown), never an EV |
| body, doors | SEDAN, COUPE, CONVERTIBLE, HATCHBACK, WAGON, SUV, CHASSIS CAB, CUTAWAY; 2-DOOR, 4DR | BodyClass, Doors |
| weight series, duty | 1500, 2500, 3500 (all vehicles but motorcycles, where a number is the engine size: "Vulcan 1500"); 150, 250, 350 (trucks and vans only: on a car "GLE 350" is a model number); HD, SD | a weight number or ton rating in the model, series or trim; GVWR class (light up to class 2G, heavy from class 3). A model that is only a number (Chevrolet's "4500" low-cab-forward truck) is not NHTSA's "4500HD": HD then needs the decode's own words |
| generation | CLASSIC (Ram 1500 Classic) | assembly plant: Warren built the Classic, Sterling Heights the new truck (as lib/fueleconomy-match.mjs) |
| other words | anything else ("300" in C 300, "TRX", "POLICE INTERCEPTOR") | pinned only when the VIN's series or trim says that word |

Names and VIN text are compared as tokens split where letters meet digits, except vocabulary words: "GLE350" and
"GLE 350" line up, "4MATIC" stays one word, and a trailing "+" stays on its number ("EQS 450+" is not "EQS 450"). A
part of a VIN word of two or more letters pins alone (GM's "2SS" is an SS); a single character or a number pins only
with the word's other parts around it: trim "Carrera 4S" pins "911 CARRERA 4S", not "911 CARRERA S" or "911 CARRERA
4"; "M40i" is not the "X4 M"; "350h" is "NX 350H", not "NX 350"; "C350e" still pins "C 350 E". A model number matches
only as whole words of the VIN's text: trim "G550" is NHTSA's G550, not the AMG G55.

A value mcp.vin's decode checks filled in (the drive of a 2023 EQS 450+, which vPIC leaves empty, from NHTSA's test
cars or EPA's configurations) may pin a word, but the note never calls it the VIN's own: "4MATIC (the drive mcp.vin's
decode checks give from NHTSA's test cars or EPA's configurations, not from this VIN)".

vPIC gives a trim the VIN does not pin as a list of the possible trims ("Carrera S / Carrera 4S", "LX, LXS",
"SX; X-Line SX"). Each trim of the list is resolved on its own: when all give the same names, those stand; when they
differ, the names of all of them are candidates and the trim is what the VIN does not give. A slash between single
characters ("R/T", "1/2 Ton") and "w/" are part of one trim.

Per source (NHTSA recalls, complaints, 5-Star ratings; EPA for renamed models; the price service by decoding listings):

- **exact** (the *specific* names): every qualifier of the name is pinned by the VIN. The most specific names win, by
  dimensions and then by words ("SILVERADO 1500" over a plain "SILVERADO"; "911 CARRERA S" over "911 CARRERA" for a
  Carrera S). Exception: a plain name passed over only for a weight series or duty stays exact when the year's list
  names no other weight series or duty of the model (no "SUBURBAN 2500": every SUBURBAN listed is a 1500).
- **general**: the vehicle's family name, which recalls and complaints count together with the specific names (see
  below); ratings never do (they are per version). Either a plain name passed over for a more specific one (SILVERADO
  beside SILVERADO 1500, RAV4 beside RAV4 HYBRID, GLC 300 beside GLC 300 4MATIC), or a source name that is the decoded
  name without a qualifier the decode itself states: weight series, duty, length, body, drive, powertrain, cab or doors
  (PROMASTER for a Promaster 2500, NAVIGATOR for a Navigator L, CR-V for a "CR-V Hybrid", RAM for a "Ram Chassis Cab").
  Guards: it must be the leading words of a specific name; it must not be shorter than vPIC's own model name for the
  vehicle (COROLLA is not the family of a COROLLA CROSS); with the specific name's next word it must not start another
  vPIC model of the make and year by a word the vocabulary does not know; a sibling marked with "+" (EQS 450+ beside EQS
  450 4MATIC) is not the family. When nothing else matches, such a name is the general name alone (`general_only`).
- **a left-out word that is no qualifier**: a shorter name that leaves out any other word (IMPALA for an "Impala
  Limited", MALIBU for a "Malibu Limited", KICKS for a "Kicks Play", CR-V for a "CR-V Sport") may be another vehicle,
  so it is never counted: when the source has never filed anything under the decoded name for the make it is "one of
  these" (`rule: "shorter_name"`, `unknown: ["name"]`, count null), else nothing.
- **a model given as two names**: vPIC's "Caravan/Grand Caravan" is resolved once per name; the same exact names for
  both stand, otherwise the names of both are "one of these" with the model unknown. Such a model never takes a
  shorter name.
- **a bracketed model name**: "Prius Prime (PHEV)", "Giulia (952)" and "NSS250 (Reflex)" match the source's name without
  the bracket. When another vPIC model of the make and year has the same name without its bracket ("VT750 (Shadow Aero
  750)" beside "VT750 (Shadow Spirit 750)"), NHTSA's VT750 is several vehicles' name: "one of these"
  (`rule: "shared_name"`, `unknown: ["name"]`), not counted. Without vPIC's list this is not used (unchecked).
- **a body the model names**: when the decoded model names its body ("EQS-Class SUV") and the source has names with
  that body word (EQS SUV 450+), the names without it (EQS 450+, the sedan) are another body and not used. When the
  source names that body apart only in the model years either side, the names without it may be another body's: "one
  of these" (`rule: "body_apart"`), not counted. A 2023 "GLC-Class Coupe" (the older coupe) finds only GLC 300 and GLC
  300 4MATIC for 2023, where GLC 300 4MATIC first appears with the new SUV, and NHTSA files coupes as GLC 300 4MATIC
  COUPE from 2024 on. A shorter general name without a body or duty word of the decoded model (GENESIS for a "Genesis
  Coupe", COOPER for a "Cooper Convertible", JETTA for a "Jetta SportWagen", NPR for an "NPR-HD") beside the source's
  name with that word is the other body or the lighter model: related, not counted. With no such name it stays the
  general name, as above.
- **battery-electric**: when the decode's fuel type or electrification says battery-electric and the source has the
  vehicle's own name that year (EQUINOX EV, F-150 LIGHTNING BEV), the plain name (EQUINOX, F-150) is the combustion
  model sharing the nameplate: related (`match: "plain_name"`), never counted. When the year's list has only the plain
  name for a vPIC model whose name states the powertrain ("Kona Electric" -> KONA), the plain name is "one of these"
  (the nameplate it shares with the model's other powertrains), unless vPIC has no plain model of that name for the
  make and year (an electric-only nameplate): then it stays the general name alone. A long version beside its own name
  is treated the same way (YUKON beside YUKON XL is a sibling); with only the plain name listed, the length is a
  qualifier the decode states, so the plain name is the general name alone (NAVIGATOR for a 2027 Navigator L, YUKON
  for a 2027 Yukon XL's complaints). Hybrids and plug-ins keep the plain name as general, and a hybrid VIN never takes
  the gasoline version's name beside its own (2026 Accord hybrid: ACCORD HYBRID, not ACCORD SEDAN).
- **vPIC's model list not available** (dataset off, missing, unreadable or being replaced): every step that needs it
  is skipped (names that add a word of the VIN's trim, a passed-over name beside one that adds another kind of word,
  the version-name rule) and the answer says so (`unchecked: ["vpic_models"]`, note); the counts carry
  `incomplete: true`.
- **another vehicle**: a source name that starts with a longer vPIC model of the make and model year (vPIC's VIN
  patterns for that year), by a word the vocabulary does not know, is never this vehicle's name: vPIC would have decoded
  the VIN as that model. A 2023 Elantra with trim "N Line" is not NHTSA's ELANTRA N; a 2027 Bolt still matches BOLT EV
  (EV is a vocabulary word, judged against the VIN); a 2018 Civic Si still matches CIVIC SI (vPIC's 2018 Honda patterns
  decode no "Civic Si" model).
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

- **Recalls** (`modelYearRecalls`): `count` and `recalls` are the campaigns under the specific names plus those under
  the general names, one per campaign number, each tagged `nhtsa_model` and `name_class` (`specific` or `general`);
  `count_by_name` {specific: {names, count}, general: {names, count}} gives the split and `count_note` says it in one
  line ("20 campaigns: 6 filed under SILVERADO 1500, 14 under SILVERADO (all versions)."). A general lookup that fails
  leaves the specific count, with `general.count` null and the note saying so. `name_resolution` {match:
  exact|one_of|general_only, decoded_model, source_names, rule, basis, general_names, note}. `related_models` lists
  sibling versions and other related names only (SILVERADO 2500, hybrid or spelling names): "may or may not apply",
  never counted, and never a specific or general name. With candidates, `count` is null, `exact_count` keeps the
  decoded-name count and `candidates` lists each name with its campaigns; the page says "If it is X: n campaigns".
- **Complaints** (`modelYearComplaints`): the same, by complaint number, with the crash/fire/injury/death summary over
  the combined list (owners of a version often file under the plain name: 818 of 915 complaints from Wrangler 4xe VIN
  patterns are filed under WRANGLER). The page and the car sheet show the split in one short line, values first.
- **5-Star ratings** (`modelYearRatings`): the same, and the rated version that fits the VIN leads
  (`chooseRatingVariant`): `variant_match` is `exact` (body and drive agree with the VIN, and every other word of the
  description; a description without a drive is exact only when no fitting version states one), `one_of` (fits, but
  the VIN does not give some of it, or several fit; the note says whether they are all rated the same, or that the only
  fitting version may or may not be this one), `none_fit` (no version fits; NHTSA's first is shown and the note says
  so) or `only_version`. A drive or powertrain word that fits only by what mcp.vin's decode checks filled in (from
  NHTSA's test cars or EPA's configurations) is said so in the note, never presented as the VIN's own. The variant reader knows every word NHTSA writes in the ratings file (17,721 descriptions,
  model years 1990-2027, enumerated from the file): body codes (`C` = convertible since model year 2011, `HB` / `5 HB`
  / `3 HB` = hatchback, `SW` = wagon, `PU` = pickup, `PV` / `CV` / `MV` = passenger, cargo and mini van, `SUV`), doors
  (`2 DR`, `4-DR.`: since 2011 a bare door count is a closed car), cab codes (`PU/RC`, `PU/EC`, `PU/CC`), drive,
  powertrain (`BEV`, `HEV`, `PHEV`, `MHEV`, `ICE` ...), release and equipment words (`w/SAB`). A code is read only as
  a word of its own (the C of "C230" is part of the name). Any other word is another version's word: never exact.
- **Fuel economy** (`lib/epa.mjs`): the existing matcher already reads series, trim, drive and powertrain; when it
  finds nothing under the decoded name, the reviewed aliases are tried and the answer says "EPA lists the Supra as GR
  Supra".
- **Prices** (`lib/market.mjs marketForVehicle`, the one entry for the web route and any later REST route or MCP tool):
  the price service decodes every dealer listing's VIN with the same local decoder (cached per VIN descriptor,
  positions 1-8 and 10-11) and matches the decoded make, model and model year, preferring the VIN's own vPIC Series
  when 5 or more such cars are priced. Weight series (1500, 2500, 3500, 1/2 ton, Transit 350 HD ...) are never mixed
  silently, and for a pickup or van (`work=1`, from the decode's body and vehicle type) not at all: the same weight
  series under other series names first (`same_weight_series`), then model years +/-2 (`wider_years`), else the cars
  there are (`few_same_series`), else no comparables (`series_not_listed`); a pickup or van whose weight series the
  VIN does not give, listed in several, gets no price (`reason: "series_unknown"`). Other vehicles may include other
  series, said with `other_series`, `series_used` and `series_unknown_cars`. `match` says `vin_decoded` or
  `dealer_name` (the dealers' own model text, as before: older price service, or too few decoded matches; for a
  pickup or van only dealer names of its own weight series). The Price tab decodes a VIN with the local vPIC copy
  only, never NHTSA's live decoder; without a local decode it sends the browser's year, make and model.

`/api/vin/{vin}/recalls`, `/complaints`, `/safety`, MCP `lookup_recalls` and full reports resolve the names on the
decode with its checks applied (`sourceNamesFor`), once per decode: the answer is kept (up to 2,000 decodes, 30
minutes) and dropped when vpic.db, a NHTSA copy or the alias file is replaced (lib/cache.mjs file stamps). The lists
are read at server start and within a minute after a refresh, not on a visitor's request. The lists come from the
local NHTSA copies only; when a copy is missing or stale the lookups use the decoded name as before and say nothing
more.

**Never a plain zero when a part was not checked.** When a general name's lookup fails, a related-name search could
not run, a "one of these" name could not be looked up, or vPIC's model list was not available, the block carries
`incomplete: true`: the count is "at least" that (or null when nothing is known), the website shows "N+" or "?" and
never a green state, the car sheet and the VIN page say "at least" or "none found under the names checked", and the
MCP tools describe the field.

## Measured (5,000 VINs, 28 November 2026; re-run after review round 4 on 29 November)

A fixed sample of 5,000 VINs from US dealer listings (private evaluation data, kept off the repository), looked up
offline on the storage server with main and with this branch against the same local NHTSA copies, network blocked
(a blocked live call is counted, never silently used). The rules were derived on the first 2,500 VINs; the figures
below are the other 2,500 (hold-out; 2,497 decode to a make, model and year), with the first half in brackets.

| Measure | main | this branch |
| --- | --- | --- |
| Recalls: campaigns counted (specific + general names) | 54.9% (1,372) [54.0%] | 69.0% (1,722) [68.7%] |
| Recalls: none counted, but a related name has campaigns | 13.9% (347) [14.0%] | 1.2% (29) [1.0%] |
| Recalls: "one of these" shown (count unknown) | 0 | 1.0% (26) [0.8%] |
| Recalls: the general name adds to the count | 0 | 3.4% (85; 14 as the only name) [2.7%] |
| Recalls: headline count lower than main | - | 2 of 2,497 [1 of 2,500]: electric versions, see below |
| Complaints > 0 | 69.5% (1,736) [67.4%] | 83.7% (2,089) [82.3%]; "one of these" 1.2% [0.7%] |
| Complaints: the general name adds to the count | 0 | 5.2% (129; 18 as the only name) [4.7%] |
| Complaints: headline count lower than main | - | 7 of 2,497 [6 of 2,500]: electric versions, see below |
| Rated, model year 2011 on | 61.6% (1,516 of 2,463) [61.8%] | 88.3% (2,175) [88.1%]; "one of these" 1.0% |
| Rating version (all 5,000): exact / only version / one of these / none fits | - | 2,552 / 1,242 / 522 / 86 (before review round 4: 2,601 / 1,231 / 479 / 91, of the exact 45 with another body) |
| Fuel economy shown, light duty | 94.5% (2,173 of 2,299) [93.9%] | 94.5% (2,173) [94.0%] |
| Complaint name = NHTSA's own label for that VIN pattern (1,254 VINs whose pattern has 3+ complaints, one label for 60%+) | 81.1% | 97.2% [96.5%] |
| Price: comparables returned | 99.8% [99.7%] | 99.9% [99.9%] |
| Price: median comparables | 96 [100] | 147 [159] |
| Price: listings shown whose own VIN decodes to the same make and model | 96.4% | 100.0% |
| Price: same vPIC series, where both are known | 81.1% | 100.0% |

Headline counts: the first version of this change counted only the specific names and listed the plain name apart; its
recall count was lower than main for 1.9% of the hold-out (47 VINs: a 2014 Silverado 1500 had 6 campaigns instead of
14) and its complaint count for 3.3% (82: a 2020 RAV4 hybrid had 13 complaints instead of 646). Counting the general
name brought both to 0 in either half. The battery-electric rule then moves the plain nameplate of an electric version
to related: on main vPIC's "Equinox", "F-150" and "Blazer" looked up the combustion model's records, so those counts
are now lower and the records sit in `related_models`. Every lower count is such an electric version (hold-out: 2023
F-150 Lightning recalls 13 -> 11 twice; complaints 2023 F-150 Lightning 428 -> 115 twice, 2026 Equinox EV 89 -> 12
three times, 2025 Equinox EV 251 -> 167, 2025 Blazer EV 35 -> 21; first half: 2023 F-150 Lightning recalls 13 -> 11,
complaints 428 -> 115, 2026 Equinox EV 89 -> 12 five times). The recall count is higher than main for 16.5% and the
complaint count for 18.9%.

Review round 4 (an independent review found reports showing another vehicle's data) changed 42 answers of the
5,000 against the round-3 run: shorter names that leave out a word that is no qualifier are no longer counted (2014
Impala Limited: 12 campaigns and 639 complaints under IMPALA -> "one of these", count unknown; 2016 Malibu Limited
9 / 842 under MALIBU; 2025 Kicks Play 4 / 45 under KICKS; 2019 Regal TourX, 2026 Jetta GLI, a 2001 Katana 600 and a
2000 Dyna Super Glide likewise); vPIC's "Caravan/Grand Caravan" and "NPR/NPR-HD" are "one of these" (2006 Caravan:
6 campaigns and 173 complaints under CARAVAN -> unknown); the EQS 450+ sedan is NHTSA's EQS 450+ (5 campaigns under
EQS 450 4MATIC and EQS450 -> 3; 18 complaints, now its own) and the EQS SUV 450+ its EQS SUV 450+ (complaints 2 -> 0:
the 2 were the 4MATIC's); the 2011 Ram Chassis Cab 5500 is RAM 5500 (recalls 4 -> 8, complaints 0 -> 23); a 2015
Golf SportWagen no longer counts the hatchback's GOLF (recalls 13 -> 3, complaints 190 -> 59); 2027 Yukon XL and
Escalade ESV complaints count YUKON and ESCALADE as the general name alone (0 -> 2); the 2024-2026 Accord hybrid is
rated only as ACCORD HYBRID (8 answers no longer list ACCORD SEDAN).

Fuel economy barely moves: the EPA matcher already read series, trim, drive and powertrain; the aliases add the
renamed models (GR Supra, GTI). The remaining complaint-label differences are mostly owners filing a hybrid, 4xe or
4MATIC under the plain name; those complaints are now in the count as the general part.

Prices, two ways tried: (a) resolve the decoded vehicle to the dealers' model text at query time: comparables 99.4%,
median 40, 91.9% the same make and model: worse than main; (b) decode every listing's VIN at build time (54,487 VIN
descriptors, 5.7 minutes, 99.4% of 1.75 million cars decoded): the figures above. (b) is what the branch does.

The price figures count listings from every dealer platform crawled on 28 November 2026. Four platforms were dropped
from the crawl afterwards (Team Velocity, DealerCarSearch, AutoDealersDigital, AutoDrivenMarketing): 20.4% of the
cars in that copy (356,850 of 1,745,214). Without them, on the same hold-out: main returns comparables for 99.7% with
a median of 76, this branch for 99.8% with a median of 118, still 100.0% the same make and model and 99.9% the same
series; answers on fewer than 5 cars rise from 15 to 23. The counts fall by about a fifth; the comparison holds.

Weight series (review round 4), on the same copy without the dropped platforms, every listing scored by the decoded
weight series of its own VIN where both are known: main shows another weight series in 254 hold-out answers [264]
(82.3% of such listings of the VIN's own weight series); the first version of this change in 0 [2]; the final
version in 0 [0], 100.0% of 27,098 listings [26,755]. Pickups and vans (771 hold-out VINs, as their decode says):
median 179 comparables [202]. Three of the 5,000 now get "no comparable cars" instead of a mix (no comparables:
hold-out 5 [6], first version 4 [4], main 8 [9]): a 2011 Ram Chassis Cab whose 3 listings were all of other weight
series, a 2001 Express with 1 of 2, a 2025 Chevrolet 4500HG. No answer needed the wider model years or "few cars"
notes on this sample.

Named cases (main -> this branch; recalls, complaints): 2020 Silverado 1500 crew cab 4WD (the dealer-listing VIN above)
0 -> 12 campaigns, 0 -> 763 complaints, rated as a crew cab 4WD (NHTSA lists no plain SILVERADO for 2020); 2014
Silverado 1500: 14 -> 20 (6 under SILVERADO 1500 + 14 under SILVERADO), 124 -> 1,563 (1,439 + 124); 2020 RAV4 hybrid:
6 -> 6 (5 + 1), 646 -> 659 (13 + 646); 2015 F-150 SuperCab: 14 and 1,758 as before, rated as F-150 SUPERCAB; 2024 and
2025 Promaster 2500: 0 -> 6 and 5 campaigns, 0 -> 13 and 7 complaints, all under PROMASTER; 2027 Navigator L: 0 -> 2
campaigns and 0 -> 1 complaint under NAVIGATOR. The Supra's fuel economy and comparables come under GR Supra, the
GTI's fuel economy under GTI.

Hand check: 30 changed answers drawn at random from the hold-out, judged one by one for wrong promotions, three times.
The first draw found 1 (a Porsche 911 whose trim vPIC gives as "Carrera S / Carrera 4S" got the base Carrera's and
Carrera 4's names as exact); the trim-list and word rules above fixed it and 29 other answers of the same kind. The
second draw found 1 (a 2027 Corolla hybrid sedan took the year's only hybrid name, COROLLA CROSS HYBRID); the vPIC
model check fixed it (3 answers). The third draw, on the final code, found 0.

The general name, hand-checked the same way (30 answers where it adds to the count, drawn twice from the hold-out):
no general name that is not the vehicle's family. A first version of the guard let a 2023 Elantra with trim "N Line"
take ELANTRA N (fixed by the longer-model rule above) and counted EQS 450+ as the family of EQS 450 4MATIC (fixed by
the "+" rule; since review round 4 "+" stays on its number, so the EQS 450+ is NHTSA's EQS 450+). Electric versions that share a nameplate (Equinox EV, Blazer EV, F-150 Lightning) no longer count the
plain name (21 hold-out answers and 16 of the first half changed): Equinox EV complaints 101 -> 12 (89 related),
Blazer EV 139 -> 78 (61), F-150 Lightning campaigns 24 -> 11 (13) and complaints 543 -> 115 (428). Owners of those VIN
patterns do file 25 of 61, 29 of 102 and 16 of 92 complaints under the plain name; those are in the related list.

Still missing after the change (hold-out): model year 2027 cars NHTSA has no complaints or ratings for yet (Equinox,
Traverse, Acadia, Sentra, CX-5, Civic, K4); heavy-duty trucks and vans EPA does not rate and NHTSA rarely does
(F-250, F-350, F-550, Transit, Ram 3500); BMW's 2025-2026 X3 under EPA's new names.
