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
- **MINI** (since 1.9.0; see "MINI" below): NHTSA files MINI versions with the series words before the model (COOPER
  CLUBMAN, COOPER S CLUBMAN, JCW COUNTRYMAN ALL4) and also under vPIC's model name alone (CLUBMAN, COUNTRYMAN), which
  owners of every version use. That plain name is the family name of such a name although it is not its leading words:
  general, counted with "(all versions)". MINI only: for other makes words before a model make another vehicle (GRAND
  CHEROKEE). In 5-Star ratings, a MINI name with the word of another of MINI's vPIC models (CLUBMAN, COUNTRYMAN,
  PACEMAN, CONVERTIBLE, ROADSTER, COUPE, HARDTOP) rates that model and is left out for a VIN vPIC decodes as one of
  them: COOPER ROADSTER does not rate a Cooper Convertible, COOPER S CONVERTIBLE does not rate a Cooper Roadster.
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
Prime = RAV4 Plug-In Hybrid = RAV4 PHEV (2021 on), Volkswagen Golf GTI = GTI, MINI Cooper Convertible = CONVERTIBLE
(5-Star ratings only, 2017 on). Each entry has the reason and the evidence from the local copies; add one only with
the same.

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
  `count` null with `available: true` means "one of these" (1.8% of answers on the second review's sample), never
  zero. NHTSA's campaign text is read for two narrow questions (next section): a campaign under a general or pooled
  name whose text names only other bodies or weight series is set aside (`set_aside` {count, recalls, note}, each
  with `text_check` {result: "set_aside", basis, reason}; the count line says "Not counted: ..."), and a campaign
  under the plain name of a long version whose text names the long version is counted (`name_class: "text"`,
  `text_check` {result: "counted", reason}, `count_by_name.text` {names, count}).
- **Complaints** (`modelYearComplaints`): the same, with the crash/fire/injury/death summary over the combined list
  (owners of a version often file under the plain name: 818 of 915 complaints from Wrangler 4xe VIN patterns are
  filed under WRANGLER). The page and the car sheet show the split in one short line, values first. Complaints are
  counted by rows, as on main and as NHTSA's complaint file and its complaints API count them: older reports
  (received 1995 to October 2004) have one row per problem, each with its own summary, and NHTSA's API counts each
  row (a 1994 GMC Sonoma: 306, its rows; 236 complaint numbers). When the count joins several names, a row that
  appears word for word under an earlier name (complaint number, dates, component, summary, crash, fire, injuries and
  deaths all the same) is counted once; nothing else is merged. Review round 5 counted complaint numbers instead; round
  6 went back to rows.
- **5-Star ratings** (`modelYearRatings`): the same, and the rated version that fits the VIN leads
  (`chooseRatingVariant`): `variant_match` is `exact` (body and drive agree with the VIN, and every other word of the
  description; a description without a drive is exact only when no fitting version states one), `one_of` (fits, but
  the VIN does not give some of it, or several fit; the note says whether they are all rated the same, or that the only
  fitting version may or may not be this one), `none_fit` (no version fits; NHTSA's first is shown and the note says
  so) or `only_version`. A drive or powertrain word that fits only by what mcp.vin's decode checks filled in (from
  NHTSA's test cars or EPA's configurations) is said so in the note, never presented as the VIN's own. Versions that
  differ only by NHTSA's release words ("PV FWD" and "PV Later Release FWD" for the 2024 Carnival, "FWD" and "FWD
  EARLY RELEASE" for the 2026 Encore GX) are "one of these" (`unknown: ["release"]`), never exact: the note names
  both, and the VIN does not say which release it is. The variant reader knows every word NHTSA writes in the ratings file (17,721 descriptions,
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
  positions 1-8 and 10-11; positions 1-8 and 10-14 for a WMI with 9 as its third character, whose maker code continues
  in positions 12-14, and for a descriptor whose 11-character decode is blank, such as Isuzu-built chassis cabs, 54D
  and JAL; see "Price comparison: listing decodes" below) and matches the decoded make, model and model year, preferring the VIN's own vPIC Series
  when 5 or more such cars are priced. Weight series (1500, 2500, 3500, 1/2 ton, Transit 350 HD ...) are never mixed
  silently, and for a pickup or van (`work=1`, from the decode's body and vehicle type) not at all: the same weight
  series under other series names first (`same_weight_series`), then model years +/-2 (`wider_years`), else the cars
  there are (`few_same_series`), else no comparables (`series_not_listed`); a pickup or van whose weight series the
  VIN does not give, listed in several, gets no price (`reason: "series_unknown"`). Other vehicles may include other
  series, said with `other_series`, `series_used` and `series_unknown_cars`. `match` says `vin_decoded` or
  `dealer_name` (the dealers' own model text, as before: older price service, or too few decoded matches; for a
  pickup or van only dealer names of its own weight series). The Price tab decodes a VIN with the local vPIC copy
  only, never NHTSA's live decoder; without a local decode it sends the browser's year, make and model. With a local
  decode the website always sends `work` (0 or 1); a request without it (the website before this change) never gets
  decoded listings of several weight series: the price service answers it from the dealers' own model text, as it
  did before, so the deploy order below cannot mix weight series in between.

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

## Campaign text (`lib/campaign-text.mjs`, review rounds 5 and 6)

NHTSA files many versions under one name: C250 for the C250 sedan and coupe, PROMASTER for every weight series of the
van, SILVERADO for every Silverado. Its campaign text often says which versions a campaign is for ("2012-2015 C250
Coupe", "Ram Promaster 2500 and 3500"). The text is read for two narrow questions, as plain words only. One rule
holds for both (review round 6): doubt falls back to what the code did before the text was read. A campaign the
reader is not sure about is never set aside (it counts), and a plain-name campaign is never counted for a long
version on doubt (it does not count).

**Set aside** (`setAsideByText`): a campaign reached through a general name, or through a specific label that names no
body or weight series, is not counted when the vehicle's own body (or weight series) is stated by the decode, never a
value the decode checks filled in, and NHTSA's text:

- names the label's family (the label without drive, powertrain, body, cab, duty or length words: E 400 for "E 400
  4MATIC") at least once,
- names it every time with a body word (or weight series or duty word: 2500, 3500 HD, Light Duty, HD), read up to the
  next word that is none of these, through lists ("C300 4MATIC Cabriolet", "Promaster 2500 and 3500"),
- and never with the vehicle's own body or weight series, and never on its own ("2014 C250," counts).

Anything else counts as before. Bodies that may be the same car in other words are never evidence: SUV, wagon and
hatchback; SUV and coupe (the GLE Coupe and other coupe-shaped SUVs, which vPIC decodes as SUVs: a 2016 GLE450 Coupe
counts all five of its "GLE450 Coupe" campaigns, 15V709000, 16V440000, 17V081000, 18V272000 and 21V197000); pickup
and chassis cab; Mercedes-Benz's four-door "Coupe" CLA, CLS and AMG GT 4-door, which vPIC decodes as sedans (a CLA250
"Coupe" campaign is the CLA250 sedan's). A door count after the name ("Mazda3 5-door") is doubt, and the campaign
counts.

How the words after a name are read: the first run of words, up to a comma, "and", "or", "&", "/", an end word
(vehicles, models, trucks, units, cars) or a full stop, semicolon or bracket, decides the kind (body, weight series
with duty, length). Words that belong to a version's name but say no body are passed over (4MATIC and 4-Matic, AMG,
BlueTEC, cargo, passenger, window, series, regular, crew or double cab, high or low roof, extended, long or short
wheelbase, box and bed words, drive and powertrain words). CHASSIS CAB, CAB CHASSIS, CUTAWAY and INCOMPLETE are the
chassis body. The reader is given every model name NHTSA files for the make and model years (`labels`).

- A list goes on only with an item of the kinds the mention already named, plus passed-over words ("Promaster 2500
  and 3500", "C300 Cabriolet, C300 Coupe", "Savana vans 2500, 3500 and 4500 series").
- An item that plainly starts another vehicle ends the list: one of the make's NHTSA names ("C300 4Matic Cabriolet,
  C43 AMG 4Matic Cabriolet", NHTSA's AMG C43), or a model year, make or number followed by a word the reader does not
  know.
- Any other item is doubt, and the campaign counts: "325i sedans, coupes, convertibles, and Sport Wagons"
  (14V428000: SPORT is no body word, so the BMW E46 wagons count), "Ram 2500/3500 pickup trucks heavy duty cab
  chassis" (09V078000, a Ram 5500 chassis cab counts), "SLS AMG Cabrio" when SLS is none of the make's names, "Elantra
  GT vehicles".
- A word that starts the rest of the sentence (equipped, manufactured, built, sold, fitted, modified, with, for, in,
  that ...) ends the list after its item: "Murcielago Coupes and Roadsters fitted with ..." (13V470000) reads both
  bodies. A body or weight word after that word in the same item is doubt.
- Doubt too: a door count; CHASSIS on its own (the platform sense, "E-350 chassis"); a body or weight word after a
  word the reader does not know in the same item, or right after an end word.
- The vehicle's own body or weight word anywhere else in the text is doubt, unless it belongs to another of the
  make's names, read back over passed-over words: in 16V363000 every "Sedan" is a C300's, C350's or C63 AMG's ("C300
  4-Matic Sedan", "C63 AMG Sedan" for NHTSA's AMG C63), so a 2011 E350 sedan is still set aside ("E350 Coupe ...
  E350 Convertible"); "228i xDrive Gran Coupe" is doubt for a 2022 M440i coupe (GRAN is no word the reader knows),
  and 23V584000 counts.
- A text's "van" also covers a cutaway or chassis cab of that van ("E-150, E-250, and E-350 vans modified by
  MobilityWorks", 15V729000, counts for an E-350 cutaway), never the other way.
- The reason names everything the text names for the name, never fewer: "the SAVANA 2500, 3500 and 4500 Vans only"
  for a 1500 van (10V138000), "the Murcielago Coupes and Roadsters only", "the Silverado 1500 Light Duty only".

A set-aside campaign is not hidden: it sits in `recalls.set_aside` with the reason a person can
read ("NHTSA's campaign text names the C250 Coupe only"), the count line says "Not counted: N campaigns whose NHTSA
text names only other versions", the website lists them under "Not counted", the car sheet says "plus N not counted",
and a zero with set-aside campaigns is never shown green.

**Counted by text** (`namesVersion`): a long version (Escalade ESV, Yukon XL, Grand Cherokee L) does not count the
plain name's campaigns (they may be the short version's), except a campaign whose text names the long version itself
("2015 Cadillac Escalade and Escalade ESV"): that campaign is counted, tagged `name_class: "text"` with the reason in
`text_check`, and `count_by_name.text` gives how many. The text must name the long version for the vehicle's model
year: the last model years the sentence gives before the name (else the first after it) must include it
("2021-2023 Jeep Grand Cherokee L" counts for a 2022, "2023-2024 Jeep Grand Cherokee L" does not). A range ("2021-2023",
"2015 through 2017") is every year in it, a list ("2020 and 2023", "2021, 2022, and 2023") only those years, and years
the text takes out after the name ("except 2022 models") are removed; a name with no model years in its sentence
counts. A negated mention never counts: a negation in the few words before the name ("excluding the Grand Cherokee
L", "but not the Grand Cherokee L", "does not include the Grand Cherokee L") or "are not" / "not affected" in the few
words after it ("Grand Cherokee L vehicles are not affected"); a "not" that narrows the vehicles ("2021 Jeep Grand
Cherokee L vehicles not equipped with automatic high beams", 21V797000) or stands in another sentence (14V152000,
"... (feature code MYC).  The subject vehicles may have a ... line that is not securely seated") negates nothing. The
word before the name must be a make, a model year or a plain word (and, the, certain, model year ...): "Grand Wagoneer
L" is not the Wagoneer L. Complaints stay as they are (an owner's text is no maker's list), and the electric rule is
unchanged.

Known limits, left counted: NHTSA's body codes in a text ("D2, DJ, DS", 10V474000 for the 2011 Ram chassis cabs) say
nothing a reader can check without guessing; texts that name no model ("ON CERTAIN PICKUP TRUCKS AND SPORT UTILITY
VEHICLES", older campaigns) or point to a list elsewhere ("For a full list of the affected models visit ...") are
counted as before; a campaign NHTSA files under a label that already names a body is not checked. The reader knows
only the names NHTSA files under the vehicle's own make text: NHTSA files the SLS under MERCEDES BENZ (no hyphen), so
19V010000's "SLS AMG Cabrio" is doubt for the MERCEDES-BENZ E350 and the campaign counts for 2010-2014 E350 sedans and
wagons, although it names only the E350 Coupe, 4Matic Coupe and Cabrio (a right set-aside of review round 5 given up
under the doubt rule).

## Measured (5,000 VINs, 28 November 2026; re-run after review rounds 4, 5 and 6 on 29 November)

A fixed sample of 5,000 VINs from US dealer listings (private evaluation data, kept off the repository), looked up
offline on the storage server with main and with this branch against the same local NHTSA copies, network blocked
(a blocked live call is counted, never silently used). The rules were derived on the first 2,500 VINs; the figures
below are the other 2,500 (hold-out; 2,497 decode to a make, model and year), with the first half in brackets.

| Measure | main | this branch |
| --- | --- | --- |
| Recalls: campaigns counted (specific + general names) | 54.9% (1,372) [54.0%] | 68.9% (1,721) [68.7%] |
| Recalls: none counted, but a related name has campaigns | 13.9% (347) [14.0%] | 1.2% (29) [1.0%] |
| Recalls: "one of these" shown (count unknown) | 0 | 1.0% (26) [0.8%] |
| Recalls: the general name adds to the count | 0 | 3.4% (85; 14 as the only name) [2.7%] |
| Recalls: headline count lower than main | - | 11 of 2,497 [6 of 2,500]: 9 [5] set aside by campaign text, 2 [1] electric versions |
| Complaints > 0 | 69.5% (1,736) [67.4%] | 83.7% (2,089) [82.3%]; "one of these" 1.2% [0.7%] |
| Complaints: the general name adds to the count | 0 | 5.2% (129; 18 as the only name) [4.7%] |
| Complaints: headline count lower than main | - | 7 of 2,497 [6 of 2,500]: all electric versions |
| Rated, model year 2011 on | 61.6% (1,516 of 2,463) [61.8%] | 88.3% (2,175) [88.1%]; "one of these" 1.0% |
| Rating version (all 5,000): exact / only version / one of these / none fits | - | 2,501 / 1,242 / 573 / 86 (review round 4: 2,552 / 1,242 / 522 / 86; before it: 2,601 / 1,231 / 479 / 91, of the exact 45 with another body) |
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
are now lower and the records sit in `related_models` (hold-out: 2023 F-150 Lightning recalls 13 -> 11 twice;
complaints 2023 F-150 Lightning 428 -> 115 twice, 2026 Equinox EV 89 -> 12 three times, 2025 Equinox EV 251 -> 167,
2025 Blazer EV 35 -> 21; first half: 2023 F-150 Lightning recalls 13 -> 11, complaints 428 -> 115, 2026 Equinox EV
89 -> 12 five times). After review round 4 these were the only lower counts on this sample, but not on every sample:
on the second reviewer's 4,336 listing VINs, 15 lower counts of 9 VINs were long versions and a 1995 Sierra (review
round 5 below). Since review round 5 the campaign text lowers some recall counts on purpose (the table); complaint
counts are lower only through the electric and long-version rules (review round 6 below). The recall count is higher than main for 16.6% and the complaint count for 18.9% [16.9%, 19.4%].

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

Review round 5 (a second independent review, of 984982e) changed, against the round-4 run on the 5,000: recalls 27
lower and 8 higher, complaints 7 lower, ratings 51 exact -> "one of these", nothing else; on the reviewer's own 4,336
listing VINs: recalls 73 lower and 7 higher, complaints 32 lower, ratings 3.

- Every lower recall count is a VIN with campaigns set aside by their text (27 and 73 VINs; 40 and 105 VIN-campaign
  pairs, 106 distinct vehicle-campaign pairs over both samples, each judged by hand against NHTSA's text: all are
  other versions' campaigns). A first version of the reader set aside 148 distinct pairs, 45 of them wrongly: E-150
  and E-350 cargo and conversion vans with campaigns for "E-350 chassis" or "Wagons and Cargo Vans" lists, cutaways
  and chassis cabs with campaigns for "vans", Promaster 1500 and 2500 vans, a 2019 F-150 (22V252000), a 2014 Elantra
  hatchback with "Elantra GT vehicles" (17V769000). The list, doubt and van rules above fixed all 45; 3 right ones came
  in (16V184000, "Express and GMC Savana incomplete vehicles", for complete 2014 Savana vans).
- Every higher recall count is a long version whose plain-name campaigns name it for its model year (Grand Cherokee L
  2021-2024, 2015 Escalade ESV, 2015 Yukon XL: 102 pairs, 57 distinct, each judged by hand). The model-year rule
  removed 8 wrong ones of the first version (Grand Cherokee L and Wagoneer L campaigns for model years the text does
  not give them).
- Every lower complaint count is a model year 1986-2002 vehicle whose rows the one-name path now counts by complaint
  number (the many-name path already did; review round 6 went back to rows): 5,000: 7 answers, 145 fewer complaints, median 7, at most a 1995 Taurus
  1,303 -> 1,205; second sample: 32 answers, 232 fewer, median 4, at most a 1994 Sonoma 261 -> 224.
- The rating changes are the release twins: 2026 Encore GX and Trailblazer FWD and AWD next to their EARLY RELEASE
  versions (51), the 2024 Carnival PV and PV Later Release (2).

The reviewer's sample, every count lower than main with its reason: recalls 44 (29 set aside by text, 8 electric
versions, 7 long versions), complaints 56 (29 complaint numbers, 20 electric versions, 7 long versions); on the 5,000:
recalls 17 (14 set aside, 3 electric), complaints 19 (13 electric, 6 complaint numbers). The long versions, on the
reviewer's sample: the 2015 Escalade ESV recalls 6 -> 7 of main's 9 (three VINs; 14V007000 names the Escalade ESV,
18V586000 and 19V645000 only the "Cadillac Escalade"); not recovered: the 2002, 2004 and 2006 Escalade EXT and the 2004
Envoy XL (their plain-name campaigns are old texts that name no model, "ON CERTAIN SPORT UTILITY VEHICLES", or
replacement parts), and their complaints (by design). The 1995 Sierra (complaints 284 -> 264) is the complaint-number
count.

Review round 6 (a third independent review, of 776f8c5, with a third sample: 4,600 listing VINs drawn from groups
neither earlier sample had, mostly chassis cabs, vans, pickups and names NHTSA files several versions under; 4,583
decode) found 13 VIN-campaign pairs set aside wrongly (7 distinct vehicle-campaign pairs): the 2016 GLE450 Coupe, which
vPIC decodes as an SUV (5 campaigns for each of 2 VINs), two 2010 Savana 4500 cutaways (10V138000, "vans 2500, 3500 and
4500 series") and a 2009 Ram 5500 chassis cab (09V078000, "2500/3500 pickup trucks heavy duty cab chassis"). Its scan
of every campaign text found the same cut-short lists in 14V428000 (the BMW E46 Sport Wagons), 13V470000 (Murcielago
roadsters) and 16V880000 (Sterling Bullet 5500). Round 6 reads any list item that does not plainly go on with the list
as doubt, and counts complaints by rows again (the rules above). Against the round-5 run, on the 5,000, the second
and the third sample:

- Recalls: no change; 2 higher; 17 higher. No campaign is set aside that round 5 counted, on any sample. 27
  VIN-campaign pairs round 5 set aside now count (0, 2 and 25): the 13 wrong ones above, and 14 right ones given up
  under the doubt rule: 19V010000 for 13 E350 sedans and wagons of 2011-2014 ("SLS AMG Cabrio", known limit above) and
  23V584000 for a 2022 M440i coupe ("228i xDrive Gran Coupe"). The reason changed for 3 VINs (14V152000 for Silverado
  2500 HD and 3500: "the Silverado 1500 Light Duty only", was "the Silverado Light Duty only"). The 241 set-asides left
  on the third sample are ones the reviewer judged right one by one.
- Recall counts lower than main, every one with its reason: 17 on the 5,000 (14 set aside by text, 3 electric
  versions), 44 on the second sample (29 set aside, 8 electric, 7 long versions), 59 on the third (56 set aside, 2
  electric, 1 long version).
- Complaints: higher than round 5 for 8, 36 and 60 answers (rows again). Lower than main only through the electric
  and long-version rules: 13 on the 5,000 (all electric: Equinox EV, F-150 Lightning, Blazer EV), 27 on the second
  sample (20 electric: Soul EV, Niro EV, Kona Electric, Focus Electric, XC40 electric, Spark EV, F-150 Lightning,
  Equinox EV, Blazer EV; 7 long versions: Escalade EXT and ESV, Yukon XL, Envoy XL) and 5 on the third (3 electric;
  the 2005 Escalade EXT and a 2005 MINI Cooper S Convertible, NHTSA's COOPER S CONVERTIBLE).
- Counted by text: 103 VIN-campaign pairs over the three samples (77, 25 and 1), the same as round 5. A first version
  of round 6 skipped any sentence with "not" in it and lost 3 (21V797000 for two 2021 Grand Cherokee L, "vehicles not
  equipped with automatic high beams"; 14V152000 for a 2015 Yukon XL, a "not" in the next sentence after "(feature
  code MYC)."); the narrower negation rule above gives them back.
- Ratings: unchanged.
- The reader over every campaign text in the recall file (74,128 campaign-make-model pairs, each with every body and
  weight series as the vehicle's own): a list is read for 47 pairs, each checked by hand against the text (all right;
  one reason was reworded: 16V078000 "Passat Sedans and Wagon"). Against round 5, set-asides for 37 pairs are new: 35
  because CAB CHASSIS is now read as the chassis body (Ram 3500 and 5500 cab chassis, F-550, FCCC S2G, "F Super Duty
  Pickup only"), which sets aside only bodies these trucks never have, and 16V363000's "C300 Sedan" for C300 bodies
  other than the sedan; each judged right. 194 pairs lose a set-aside for some own body or weight series (49 for all):
  the SUV-coupe rule, list doubt and own words that belong to no name the reader knows, the direction the doubt rule
  asks for.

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

## MINI (after 1.9.0)

1.9.0 counted 3 complaints for a 2013 MINI Cooper Clubman and a 2013 Cooper S Clubman (dealer listings
WMWZF3C54DT490832 and WMWZG3C55DT575983), those filed under COOPER CLUBMAN. 1.8.0 had counted the 13 filed under
CLUBMAN, which 1.9.0 neither counted nor showed as related: COOPER CLUBMAN is the more specific name, and CLUBMAN is
not its leading words, so the general-name guard dropped it.

**MINI's names** (local copies, 29 November 2026). vPIC decodes the body as MINI's model (Cooper 2002-2010, Hardtop
2009 on, Cooper Convertible, Clubman 2008-2014 with 3 doors and 2016-2024 with 6, Countryman 2011 on, Cooper Coupe
and Cooper Roadster 2012-2015, Paceman 2013-2019) and the version as the series (Cooper, Cooper S, JCW; ALL4, SE,
S ALL4, SE ALL4 on newer cars); the trim is empty. NHTSA's names:

| vPIC model | Recalls | Complaints | 5-Star ratings |
| --- | --- | --- | --- |
| Cooper, Hardtop | COOPER, COOPER S, JCW (2007 on), JOHN COOPER WORKS (2015-2016), COOPER SE (2020-2024) | COOPER, COOPER S, JCW, COOPER SE (2022-2023) | COOPER, COOPER S, JOHN COOPER WORKS (2002-2010); COOPER / COOPER S / JCW HARDTOP (2011-2016); HARDTOP (2017-2020, 2022), HARDTOP 2DR and 4DR (2021, 2023-2027); COOPER SE (2020-2024) |
| Cooper Convertible | COOPER CONVERTIBLE (2005-2009, 2016, 2025-2026), COOPER S CONVERTIBLE (2005-2012), JCW CONVERTIBLE (2010-2012, 2021) | COOPER CONVERTIBLE (2005-2009, 2016, 2022, 2024-2026), COOPER S CONVERTIBLE (2005-2012) | none before 2011; COOPER CONVERTIBLE (2011-2013, 2015), COOPER S and JCW CONVERTIBLE (2011-2014), none (2016), CONVERTIBLE (2017-2027) |
| Clubman, 2008-2014 | COOPER CLUBMAN (2008-2014), COOPER S CLUBMAN and JCW CLUBMAN (2008-2012) | COOPER CLUBMAN (2008-2011, 2013-2014), COOPER CLUBMAN S (2008), COOPER S CLUBMAN (2008-2012), JCW CLUBMAN (2009-2010), CLUBMAN (2012-2014) | CLUBMAN, CLUBMAN S (2008-2010); COOPER / COOPER S / JCW CLUBMAN (2011-2014) |
| Clubman, 2016-2024 | CLUBMAN (2016-2019), COOPER S CLUBMAN (2020-2021) | CLUBMAN (2016-2019, 2022, 2024), COOPER S CLUBMAN (2020) | CLUBMAN, CLUBMAN ALL4 (2017 on) |
| Countryman | COOPER S COUNTRYMAN (2011-2012), COUNTRYMAN (2016-2021, 2025), COUNTRYMAN S ALL4, COUNTRYMAN SE ALL4, JCW COUNTRYMAN ALL4 (2025-2026) | COOPER COUNTRYMAN (2011-2013), COOPER S COUNTRYMAN (2011-2012), COUNTRYMAN (2014-2025), COUNTRYMAN S ALL4 (2025-2026), JCW COUNTRYMAN ALL4 (2026) | COOPER / COOPER S / JCW COUNTRYMAN, with ALL4 (2011-2016); COUNTRYMAN (2018 on), COUNTRYMAN SE (2019 on), with ALL4 (2027) |
| Cooper Coupe, Cooper Roadster, Paceman | no name of their own | COOPER COUPE, COOPER ROADSTER (2012-2013), PACEMAN (2013-2015) | COOPER / COOPER S / JCW COUPE, ROADSTER, PACEMAN, with ALL4 (2012-2016) |

Who files under the plain names, by the VINs in NHTSA's complaints (decoded offline): CLUBMAN in 2012 from 6 Cooper
and 3 Cooper S Clubman VINs (and 1 Countryman), in 2013 from 8 Cooper, 4 Cooper S and 1 JCW Clubman VINs, in 2014
from 2, 2 and 1; the 3 COOPER CLUBMAN complaints of 2013 are 2 Cooper S VINs and 1 without a VIN. COUNTRYMAN
(2014-2025) and COOPER COUNTRYMAN (2011-2013) come from every Countryman version. COOPER from 2011 on is mostly Hardtop
VINs, with every other model among them. COOPER CONVERTIBLE (2005-2009) is mostly the base Cooper's: of its 96
complaints of 2005, 77 are Cooper Convertible VINs without the Cooper S series and 9 Cooper S (2009: 11 Cooper, 3
Cooper S).

**Decisions.** CLUBMAN and COUNTRYMAN are vPIC's model name and the name owners of every version use beside the
series-first names: general, counted with "(all versions)" (the rule above, MINI only). The 5-Star ratings' plain
CONVERTIBLE (2017-2027) is the year's only convertible name, one rated version a year, where vPIC decodes only
"Cooper Convertible": a reviewed alias, ratings only. A rating name with another model's word (COOPER ROADSTER,
COOPER S CONVERTIBLE, COOPER S CLUBMAN) is that model's: 1.9.0 read ROADSTER as a convertible body word and rated a
2015 Cooper Convertible as the Cooper Roadster (1.8.0: the Cooper Convertible), a 2012 Cooper S Roadster as the
Cooper S Convertible, and listed Clubman, Countryman, Hardtop and Paceman versions as "one of these" for Cooper
Coupes and 2016 Cooper S Convertibles. Unchanged: plain COOPER beside a convertible's own name (related, as for the
2005 Cooper S Convertible), base-version names for an S (COOPER CONVERTIBLE for a Cooper S Convertible), and recalls
and complaints under a name with another model's word (open items).

**Measured** offline on the storage server (local copies, network blocked), 1.8.0 (6c8115d), 1.9.0 (4bf0a2f) and
this change, on every MINI VIN of the dealer-listing samples (270 VINs) and on one VIN per VIN pattern of NHTSA's MINI
complaints (983 patterns that decode as MINI; the VIN's first 11 characters):

| VIN (dealer listing) | Recalls 1.8.0 / 1.9.0 / now | Complaints 1.8.0 / 1.9.0 / now | Rating 1.8.0 / 1.9.0 / now |
| --- | --- | --- | --- |
| WMWZF3C54DT490832, 2013 Cooper Clubman | 0 / 1 / 1 (23V337000, COOPER CLUBMAN) | 13 / 3 / 16 (3 COOPER CLUBMAN + 13 CLUBMAN, all versions) | not rated / COOPER CLUBMAN / COOPER CLUBMAN |
| WMWZG3C55DT575983, 2013 Cooper S Clubman | 0 / 1 / 1 | 13 / 3 / 16 | not rated / COOPER S CLUBMAN / COOPER S CLUBMAN |
| WMWRH33515TF84696, 2005 Cooper S Convertible | 1 / 1 / 1 | 96 / 61 / 61 (COOPER S CONVERTIBLE; COOPER, 372, related) | not rated (all three) |

- Dealer-listing VINs: 55 of 270 answers change against 1.9.0: complaints for the 5 2013 Clubmans (3 -> 16);
  ratings for 38 Cooper Convertibles of 2017-2027 (not rated in 1.8.0 and 1.9.0 -> CONVERTIBLE) and 12 Convertibles,
  Roadsters and Coupes of 2012-2016 (another model's rating, or "one of" with other models' names -> the car's own
  rating or none; for the 2015 Cooper Convertibles 1.8.0's rating again). Recalls: none change.
- VIN patterns: recalls change for 3 (2025 Countryman JCW ALL4, 1 -> 3 with COUNTRYMAN), complaints for 20 (2012
  Cooper S Clubman 2 -> 12, 2013 Cooper and Cooper S Clubman 3 -> 16, 2014 1 -> 6), ratings for 56.
- Still lower than 1.8.0 (or "one of these" where 1.8.0 showed 0), unchanged from 1.9.0: complaints of the 2005, 2008
  and 2009 Cooper S Convertible (96 -> 61, 9 -> 7, 18 -> 9: 1.8.0 counted the base Cooper's COOPER CONVERTIBLE, mostly
  base Cooper VINs); recalls or complaints "one of COOPER S" (count unknown, 1.8.0: 0 under the decoded name) for
  Cooper S Convertibles of 2013, 2014, 2015 and 2017, Cooper S Coupes of 2014 and Cooper S Roadsters of 2013-2015:
  NHTSA names the body apart in the years either side, so COOPER S (mostly hardtops) may be another body's.
- Other makes, on the third review's sample (3,411 VINs, 54 MINI) and the first 5,000-VIN sample (11 MINI), against
  1.9.0's answers from those reviews: no answer outside MINI changes (0 of 3,357 and 0 of 4,989). MINI: 8 and 2
  answers change, all of the kinds above (2013 Clubman complaints 3 -> 16; Cooper Convertibles of 2017-2027 rated as
  CONVERTIBLE; a 2012 Cooper S Coupe no longer "one of" Clubman, Countryman and Hardtop versions).

## Price comparison: listing decodes

The price build decodes one VIN per descriptor and gives every listing with that descriptor the decode. Positions 1-8
and 10-11 (model year and plant) were the descriptor; on 3,000 random listing VINs its decode equals the car's own
17-character decode for 2,997 of the 2,998 that decode, the new key for all 2,998. Two kinds of VIN need more: a WMI
with 9 as its third character (small makers, mostly trailers), whose maker code continues in positions 12-14; and a
descriptor whose 11-character decode is blank because vPIC keys the vehicle on positions 12-14 (Isuzu-built chassis
cabs, 54D and JAL, built for Isuzu, Chevrolet and Hino). In the November copy 576 descriptors (2,348 cars) decoded
blank; by 14 characters 234 decode: 54D 80 of 80 (608 cars), JAL 59 of 59 (323 cars), WMIs with a 9 59 of 86 (101
cars). Under one 11-character descriptor the cars' 14-character decodes name another make or model for 3 of the 80
54D and 22 of the 59 JAL descriptors: the longer key keeps them apart. The rest (KMU, 1FB, 4JG, 3NS and others) decode
at no length in vPIC's copy and stay on the dealers' model text. `scripts/market-decode.mjs` decodes these by 14
characters and reports `long_descriptors: true`; the build re-keys those listings in a second pass only when the
decoder reports it (an older decoder leaves the build as it was).

## Deploy order (price side)

The website and the price service are deployed apart. Order:

1. The website (this repository). With a local decode it sends `work` (0 or 1) on every Price request.
2. `scripts/market-decode.mjs` on the builder.
3. `build_market.py`, then one finished build (the long-descriptor pass needs the new decoder).
4. `market_api.py`, then a restart of the price service.

A request without `work` (the website before step 1) is never answered from decoded listings of several weight
series: the price service answers it from the dealers' own model text, as the live service does. Since review round
6 that guard also reads three-digit weight series (Transit 150, 250 and 350, as the series and the model words give
them): a 2018 Transit 250 (1FTYR2YM1JKB11562) asked without `work` got 35 listings of other weight series out of 55
from the round-5 price service; it now gets the live service's dealer-name answer again (21 of 37), and 0 of 37 with
the new website.

Measured against the live price service's code on one full build (the third review's copy of the market data), on the
second review's sample (4,390 listing VINs: 904 distinct pickups and vans by year, make, model, series and trim, 559 of
them with a known weight series) and the third review's (1,504 and 1,015). Review round 5 gave the first of these as
"the 904 distinct pickups and vans of the 5,000"; they were the second sample's. The live service shows another weight
series for 281 and 545 (209 and 414 without saying so); the new price service with the old website for 265 and 514
(199 and 392), with never more other-weight listings than the live service and never a mix it did not show; 3 of the
third sample lose a thin price (Isuzu-built 2024-2026 Chevrolet 3500HG and 4500XD chassis cabs whose only comparables
were 1 to 9 cars of similar models). With the new website: 0 show another weight series; 4 and 16 get no price where
the live service gave one (no listings of their own weight series, or a weight series the VIN does not give: a 2015
NV, a 2005 Astro, a 1986 P-Series, a 2027 Sprinter 4500; on the third sample a 2011 Express, a 2019 Sprinter, a 2015
NV and a 2006 Ram whose weight series the VIN does not give, Isuzu-built Chevrolet and Isuzu chassis cabs and Ram,
Sprinter and Toyota pickups and chassis cabs whose only comparables were 1 to 9 cars, some of other weight series),
and 31 and 51 get a price where it gave none (Ford
Commercial Chassis, Chevrolet Silverado Medium Duty, Isuzu-built 5500 chassis cabs, Ram 4500 ...).

## Open items (after review round 6)

- `none_fit` ratings: the top-level `overall` is still NHTSA's first version's, with the note saying no version fits;
  not changed in this round.
- The 2011 Ram chassis cabs: 10V474000 names them by NHTSA body codes ("D2, DJ, DS"); counted (known limit above).
- Descriptors that decode at no length (KMU, 1FB, 4JG, 3NS ...): the dealers' model text, as before.
- The price-side changes (`market_api.py`, `build_market.py` and their tests) sit in the inventory repository's
  `series-names` branch; nothing of them is deployed.
- 19V010000 for 2010-2014 E350 sedans and wagons, 23V584000 for the 2022 M440i coupe: right set-asides given up under
  the doubt rule (see the known limits); the reader would need NHTSA's names under every make text the make uses.
- MINI (see "MINI"; not changed by the MINI fix):
  - The Hardtop (vPIC's model from 2009, 2011 on in NHTSA's ratings) has no name of its own in recalls and complaints:
    NHTSA files it under COOPER, COOPER S, JCW and COOPER SE, and those VINs are most of the complaints under COOPER
    (2011: 69 of 83, 2013: 37 of 47, 2015: 41 of 56). Every Hardtop of the samples shows 0 recalls and 0 complaints,
    with nothing related, in 1.8.0, 1.9.0 and now. Counting COOPER for a Hardtop needs a decision: other models' owners
    file under it too.
  - 5-Star ratings HARDTOP 2DR and HARDTOP 4DR (2021, 2023-2027): vPIC gives the Hardtop 3 or 5 doors, the rating's
    versions say "2021 Mini Hardtop 2DR 3 HB FWD" and "2021 Mini Hardtop 4DR 5 HB FWD"; not matched (not rated, as in
    1.8.0).
  - Recalls and complaints under a name with another model's word: a 2012 Cooper S Roadster counts COOPER S
    CONVERTIBLE (1 recall, 3 complaints); 2012 and 2013 Cooper Convertibles count COOPER ROADSTER complaints (2 and 3);
    2011 and 2014 Cooper Convertibles name COOPER ROADSTER from the years either side. Leaving those names out, as
    for ratings, lets the general-name rules count COOPER or COOPER S instead (mostly hardtops; in 2014-2015 the new
    Hardtop generation): measured on the VIN patterns, 2011-2014 Cooper Convertible complaints 0-3 -> 34-83 and a
    2015 Cooper S Roadster 6 recalls and 74 complaints. Not done; it needs the same decision as the Hardtop's.
  - Base-version names for another version (COOPER CONVERTIBLE for a Cooper S Convertible, COOPER COUNTRYMAN of
    2011-2013 for a JCW Countryman) are neither counted nor related; JOHN COOPER WORKS (recalls 2015-2016) is not
    matched to series JCW.
  - "One of these" from the body rule can list other models' names (it listed Clubman, Countryman, Hardtop and Paceman
    versions for MINI Coupes and 2016 Cooper S Convertibles); MINI ratings now leave those names out, recalls,
    complaints and other makes do not.
