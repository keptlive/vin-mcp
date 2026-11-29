# Data sources and coverage - v1.9.1

Sources and implementation reviewed 24 October 2026. Public research requires no paid data
provider. Hosting, maintenance and upstream availability remain operational considerations.

| Source | Use | Scope |
| --- | --- | --- |
| [NHTSA vPIC](https://vpic.nhtsa.dot.gov/api/) | VIN decoding (NHTSA's decoder run locally on NHTSA's monthly vPIC database, with reviewed rule fixes; the live API as fallback), manufacturer-submitted attributes and Canadian specifications | US-oriented coverage; Canadian dimensions describe model variants. |
| [FuelEconomy.gov](https://www.fueleconomy.gov/feg/ws/) | Explicit EPA test configurations, emissions, price assumptions and voluntary owner MPG | Configuration-level data; owner reports are not a representative fleet sample. |
| [NHTSA recalls, complaints and ratings](https://www.nhtsa.gov/nhtsa-datasets-and-apis) | Model-year recall campaigns, owner complaints and 5-Star Safety Ratings, answered from local copies of NHTSA's daily flat files and a gentle crawl of NHTSA's APIs, with the live API as fallback ([details](nhtsa-local-data.md)) | Make, model and year, not VIN repair status; complaints are unverified owner reports. |
| [NHTSA datasets](https://www.nhtsa.gov/nhtsa-datasets-and-apis) | Manufacturer communications and defect investigations | Dated local snapshots; model-year associations do not establish VIN applicability or repair completion. |
| [Federal Reserve G.19](https://www.federalreserve.gov/releases/g19/20261007/) | New-car loan benchmark context | August 2026 observations from the October 7 release; manually refreshed, not a lender offer. |

## Outside requests and the terms that allow them (28 November 2026)

Every request mcp.vin's own machines can send outside, when, what it carries, the published terms or licence that
allow it, and the credit the site shows. Terms were read on 18 November 2026 (notes:
`/root/vin-mcp-research/source-terms-2026-11-18/NOTES.md`, not in git); quotes are from those pages. No request ever
goes to a vehicle manufacturer: their terms forbid automated or commercial use (Ford, Nissan, Subaru, VW, JLR,
GM and others, read 18 November), so the site only links to their recall pages. A visitor's address never reaches a
data source: the server asks, not the browser (the one exception, Google Fonts, is at the end).

**Web server, while answering a visitor** (192.210.135.200; each answer says where it came from in `data_source`)

| Request | When | Sends | Terms or licence | Credit shown |
| --- | --- | --- | --- | --- |
| NHTSA vPIC API, `vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues(Extended\|Batch)` | Only when the local decoder cannot decode a VIN (`decode_source.fallback_reason`) | the VIN | Published for applications: "Users/Applications attempting to use vPIC APIs will be controlled by an automated traffic rate control mechanism" ([vpic.nhtsa.dot.gov/api](https://vpic.nhtsa.dot.gov/api/)). NHTSA: "Information presented on this web site is considered public information and may be distributed or copied." No NHTSA logo without permission. | "NHTSA" named as the source; not-affiliated statement |
| NHTSA vPIC `GetCanadianVehicleSpecifications` | Research dimensions, the car sheet's size panel, and the tire-placard generation check | model year, make, model | Transport Canada's Canadian Vehicle Specifications under the [Open Government Licence - Canada](https://open.canada.ca/en/open-government-licence-canada): use "for any lawful purpose", including commercial, if the source is acknowledged and the licence linked; no suggestion of official status | "Contains information licensed under the Open Government Licence - Canada." with the licence link (every answer, `lib/research.mjs` TC_LICENCE, and the research page) |
| NHTSA API `api.nhtsa.gov`: `recalls/recallsByVehicle`, `complaints/complaintsByVehicle`, `SafetyRatings`, `products/vehicle/models` | Only as a fallback: a local copy missing, more than 7 days old (recalls, complaints) or 45 days (ratings), or without an answer for that vehicle (`data_source.fallback_reason`); `NHTSA_COMPLAINTS_FIRST=live` (off) | model year, make, model; never a VIN | NHTSA says this API "is being used by the dynamic search applications within the NHTSA.gov website" and "is NOT meant to be used by any other applications to perform bulk VIN lookups" ([api.nhtsa.gov](https://api.nhtsa.gov)). mcp.vin sends it no VIN at all, and only make/model/year questions its own copies cannot answer: that is why the local copies exist ([nhtsa-local-data.md](nhtsa-local-data.md)). | "NHTSA" named; not-affiliated statement |
| FuelEconomy.gov web service, `www.fueleconomy.gov/ws/rest/fuelprices` | Research fuel prices (no bulk file found) | nothing | EPA data is public domain: data.gov lists fueleconomy.gov under the [EPA Data License](https://edg.epa.gov/EPA_Data_License.htm), "all data produced by the U.S EPA is by default in the public domain". The site's own notice ([ORNL disclaimer](https://fueleconomy.gov/feg/ORNL-disclaimer.htm)) says its documents "may be freely distributed and used for non-commercial, scientific and educational purposes" and bars attempts "to use the system for other than intended purposes"; the web service is published for developers ([fueleconomy.gov/feg/ws](https://www.fueleconomy.gov/feg/ws/)). Vehicle photos there belong to the makers and are not used. | "EPA FuelEconomy.gov" named; not-affiliated statement |
| FuelEconomy.gov `ympg/shared/ympgVehicle/{id}` | Research owner-reported MPG (no bulk file found) | an EPA vehicle id | as above; fueleconomy.gov: "we cannot guarantee the accuracy of estimates provided by our users" (stated in the answer's scope) | as above |
| FuelEconomy.gov `vehicle/menu/...`, `vehicle/{id}`, `vehicle/emissions/{id}` | Only as a fallback: the local EPA copy missing, older than 90 days, or without that id or model year (`data_source.fallback_reason`); the report's fuel matcher (`lib/epa.mjs`) when the copy is missing or has no rows for that year and make | model year, make, model, or an EPA id | as above | as above |
| mcp.vin's dealer-listing index, `10.77.0.1:8791` (the storage server, over WireGuard) | The website's Price tab only, through `POST /api/market`, the endpoint behind that tab, listed on the home page (website only: the owner keeps prices out of the Play app) | VIN, model year, make, model, trim, ZIP, mileage | Our own server. The listings in it are collected from dealer websites by a separate crawler (not in this repo); its licence basis is **under review** (a separate terms check is running). | "Prices from public dealer listings" |
| Federal Reserve G.19 | never: copied by hand into `lib/rate-benchmarks.mjs` | nothing | "information on Board's website is in the public domain and may be copied and distributed without permission. Please cite to the Board as the source" ([disclaimer](https://www.federalreserve.gov/disclaimer.htm)) | "Federal Reserve Board, G.19 Consumer Credit" with the release link |

**Build server, on a schedule** (storage 104.37.188.237, `scripts/nhtsa-build.sh`; each file is fetched only when it changed: a HEAD request, then a conditional GET)

| Request | When | Terms or licence |
| --- | --- | --- |
| `static.nhtsa.gov/odi/ffdd/`: FLAT_RCL_PRE/POST_2010, FLAT_CMPL, FLAT_INV, seven TSBS_RECEIVED archives | daily 12:30 UTC | NHTSA public information (above), published for download on [nhtsa.gov/nhtsa-datasets-and-apis](https://www.nhtsa.gov/nhtsa-datasets-and-apis) |
| `api.nhtsa.gov/recalls/campaignNumber` (one campaign per request, 1 s apart, at most 2,500 a day) | daily, after the files | the API above; per campaign, never a VIN |
| `api.nhtsa.gov/SafetyRatings` crawl (current and next model years, about 2,200 requests, 1 s apart) | Sundays 05:00 UTC | the API above; no bulk file has what it answers (Safercar_data.csv lacks vehicle ids and variants) |
| `vpic.nhtsa.dot.gov/downloads/vPICList_lite_YYYY_MM.plain.zip` | HEAD daily 06:10 UTC; download once a month | NHTSA public information; "Standalone vPIC Databases are available for download" (vPIC API page) |
| `www.fueleconomy.gov/feg/epadata/vehicles.csv.zip`, `emissions.csv.zip` | Saturdays 08:20 UTC | EPA Data License, public domain (above) |

**By hand, when a new edition appears** (run from a workstation): NHTSA's Part 583 (AALA) reports from nhtsa.gov
(`import-aala.py`), EPA's Test Car List from epa.gov (`import-epa-test-cars.py`), the Final Theft Data notices from the
Federal Register API (`import-theft-rates.py`; Federal Register documents are federal works, 17 U.S.C. 105), NHTSA
test reports and photos from `nrd-static.nhtsa.dot.gov` and `static.nhtsa.gov/odi/ctr/` (the research pipeline behind
`data-src/*.jsonl`; `build-nhtsa-photos.py` ran once). NHTSA's crash-test database is listed on data.gov as access
level "public", rights "public".

**Client names.** The 18 November notes found importers sending a desktop Chrome User-Agent; that was replaced on
18 November (commit 2093c41, "Importers: honest client name"). Today the importers send `mcp.vin-importer/1.0
(+https://mcp.vin)`; `nhtsa-build.sh` and the two crawlers send `nhtsa-data-sync/1.0` and `nhtsa-ratings-sync/1.0`
(no contact address); `import-communications.py`, `import-investigations.py` and `import-recall-labels.py` send
Python's default (`Python-urllib`); the server's own requests send Node's default.

**The visitor's browser.** The article pages, `/examples/`, `/privacy/` and the 404 page load the Inter and JetBrains
Mono typefaces from Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`), which receives the visitor's IP
address, the page address and the browser name; Google says the API "does not set or log cookies". The privacy page
says so. The app page (`/`) loads nothing from another site. Links (manufacturer and NHTSA recall pages, dealer
listings, fueleconomy.gov, NHTSA test reports) send nothing until the visitor follows them.

**Bulk files for what is still asked live** (checked 28 November 2026): fueleconomy.gov's download page
([download.shtml](https://www.fueleconomy.gov/feg/download.shtml), read once on 28 November) offers vehicles.csv (also
as XML), the yearly guide files and the Green Vehicle Guide and SmartWay lists, but no file of fuel-price assumptions
or owner-reported MPG, so those two stay live. Transport Canada publishes its Canadian Vehicle
Specifications as CSV files on open.canada.ca (model years 2011-2023, record modified 9 December 2024), so a local
copy of the dimensions is possible for those years; it is not built (newer years would still need the vPIC endpoint).

The communication index has 5,834,958 vehicle/component association rows across seven
received-date archives. This is not a count of unique bulletins. The optional compact layout
retains every logical row and its metadata behind the same SQL view; its builder verifies
the ordered row digest before publishing a new target file.

The investigation snapshot has 154,439 source associations and 5,351 distinct action IDs.
Different reports under the same action ID are retained. Unknown model years are excluded
from exact-year searches. A missing closing date is not asserted to mean an active case.

The 2003 Honda Accord V6 automatic example, EPA ID 18657, returned 22 combined EPA MPG
and 23.5 owner-reported harmonic mean MPG from 29 submitted records (range 15-34 MPG).
The measures use different methods and samples. Counts reflect the dated verification.

Full auto.dev parity is incomplete. There is no verified nationwide plate-to-VIN API,
inventory feed, universal factory build-sheet source or VIN repair-status check in this release:
since 27 November 2026 (decided 18 November, live on the 27th) mcp.vin links to the manufacturer's and NHTSA's VIN recall pages instead (below). Cost results use explicit assumptions;
resale, maintenance and insurance values are not predictions.

Source availability, timestamps, limits and exports accompany research results. The capability
register and printable sheets describe the current implementation without implying equivalent
coverage or service performance to another provider.

## NHTSA model-year campaigns

`recallsByVehicle` answers a make/model/year with no campaigns with HTTP 400 and the body `{"Count":0,"Message":"Results returned successfully","results":[]}`. Only that exact body counts as zero campaigns; any other non-200 response stays unavailable. `ReportReceivedDate` is day-first (`15/10/2024`); `report_received_date` gives the same date as ISO `YYYY-MM-DD`, and `report_date` keeps NHTSA's original text. NHTSA's `parkIt`, `parkOutSide` and `overTheAirUpdate` campaign advisories become `park_it`, `park_outside` and `over_the_air_update`, or null when missing.

vPIC and NHTSA recall data often use different model names, and `recallsByVehicle` matches the model name exactly (case is ignored, punctuation and spacing are not: `F150` returns nothing for 2018 while `F-150` returns 19 campaigns). A 2024 CR-V hybrid decodes as `CR-V`, while three of its campaigns are filed only under `CR-V HYBRID`. A November 16, 2026 comparison of vPIC model names (30 makes, model years 2012-2025) with NHTSA's recall flat files found campaigns filed under another name for about one vPIC model name in six, in these patterns:

| Pattern (`match`) | vPIC name | NHTSA name |
| --- | --- | --- |
| `longer_name` | CR-V, Silverado, ES | CR-V HYBRID, SILVERADO 1500, ES350 |
| `spelling` | Mustang Mach-E, F 800 GS | MUSTANG MACH E, F800 GS |
| `parenthetical` | Prius Prime (PHEV) | PRIUS PRIME |
| `family_name` | C-Class, EQS-Class Sedan | C 300, AMG C63, EQS 450 |
| `make_name` | Nissan Z | Z |
| `shorter_name` | Expedition MAX, Wrangler JK | EXPEDITION, WRANGLER |
| `trailing_name` | Golf GTI | GTI |

`shorter_name` and `trailing_name` are used only when NHTSA has never filed a campaign under the decoded name itself; otherwise the shorter name is usually another vehicle (Transit Connect and TRANSIT). Names that share only a first word (Silverado LD and SILVERADO 1500) are not matched.

Reports therefore add `recalls.related_models`: campaigns filed under related NHTSA model names for the same make and year, excluding campaigns already listed, each model tagged with its `match`. They may or may not apply to the vehicle and never count as VIN status or toward `recalls.count`. Up to eight related names are looked up per make, model and year, one at a time; any others are listed in `unchecked_labels`. `/api/vin/{vin}/recalls`, MCP `lookup_recalls` and full reports all carry the same block.

The related names come from two places. NHTSA's `/products/vehicle/models?issueType=r` list returns only part of a make's model names (5-20 rows per make and year, alphabetical and cut short; the same reply on repeat), so on its own it misses most related names; `label_sources.products_api` says `partial_list`. `scripts/import-recall-labels.py` builds `data/recall-labels.db` from NHTSA's recall flat files (`FLAT_RCL_PRE_2010.zip` and `FLAT_RCL_POST_2010.zip`): every model name per make and model year, with its campaign numbers. When it is installed, `label_sources.flat_file_index` gives the newest report date in the snapshot. When the local recall copy (`data/nhtsa-recalls.db`, below) is installed and current, it supplies both the related names and their campaigns, and the products API is not asked (`label_sources.products_api: "not_asked"`); otherwise campaign details come from the live API.

The live API sometimes files a campaign under other text than the flat file (`GLE350` for the flat file's `GLE 350`; `RAM` `1500` for the flat file's `DODGE` `RAM 1500` in 2012; nothing for `C 300` in 2017, where the flat file lists 15 campaigns, because the live API files them as `C300`). In a November 16, 2026 sample of 150 campaigns, 99% of flat-file rows for other makes appeared with the same text in the live API, but only 73% of Mercedes-Benz rows did: the live API also uses the make text `MERCEDES BENZ` without the hyphen (`recallsByVehicle` for `MERCEDES-BENZ` `GL350` 2012 returns nothing; `MERCEDES BENZ` returns 3 campaigns). Campaigns the index lists under the exact or a checked related name that no live answer returned appear by number in `related_models.flat_file_only`, never in the counts.

`recalls.count` counts the campaigns under NHTSA's names for this vehicle: the specific names plus its general name (SILVERADO for a SILVERADO 1500), one per campaign number, with the split in `count_by_name` ([model-names.md](model-names.md)); related names are never counted. Every campaign carries `name_class` (`specific`, `general`, or `text`: filed under a long version's plain name, such as ESCALADE for an Escalade ESV, whose NHTSA text names the long version for that model year; `count_by_name.text` gives that part and `text_check` {result: "counted", reason} says why); every complaint carries `name_class`, and `nhtsa_model` when the count joins more than one name. `recalls.set_aside` {count, recalls, note} lists campaigns filed under a name NHTSA uses for several versions whose own campaign text names only other bodies or weight series ("the C250 Coupe only" for a C250 sedan): not counted, each with `text_check` {result: "set_aside", basis: "body" or "weight", reason}, and `count_note` says "Not counted: ...". `count` null with `available: true` means "one of these" (the VIN does not say which of several names NHTSA files it under; `candidates` gives each), never zero. Complaints are counted by rows, as NHTSA's complaint file and API count them (older reports, 1995 to October 2004, have one row per problem); when the count joins several names, a row that appears word for word under an earlier name is counted once. `recalls.related_campaigns_found` is `true` when related names carry campaigns (live or flat-file only), `false` when none were found, and `null` when related names could not be checked. `recalls.incomplete` is `true` when any part of the count could not be checked (related or general names, a "one of these" name, vPIC's model list): the count is then "at least" that, or null. `recalls.count_note` explains a count that may understate: related campaigns found, related names not checked, or (`related_models.decoded_name_in_recall_data: false`) a decoded model name under which NHTSA has never filed a campaign for that make. The web report shows related campaigns under their own heading and does not show a green zero in those cases.

Since 28 November 2026 the exact lookup uses NHTSA's own name for the vehicle when the VIN pins one (vPIC "Silverado" with Series 1500 is "SILVERADO 1500"; a hybrid CR-V is "CR-V HYBRID"), for recalls, complaints and 5-Star ratings alike, and says so in `name_resolution`; when the VIN does not pin one, `count` is null and `candidates` lists the possible names. Rules, aliases and measurements: [model-names.md](model-names.md).

### Recall build-date ranges (added 17 November 2026)

The same flat files carry the manufacturer's build-date range for each campaign row (`BGMAN`/`ENDMAN`, "Begin/End Date of Manufacturing") and the campaign's potential units affected (`POTAFF`). `scripts/import-recall-labels.py` keeps them in `data/recall-labels.db` (`campaign_builds`, `campaign_units`), joined to reports by campaign number + make + model name + model year; make and model are compared without case, spaces or punctuation (`F-150` = `F150`). Exact-name campaigns use the decoded model name; related-name and flat-file-only campaigns use the NHTSA model name they were filed under. Each campaign gets `manufactured_from` and `manufactured_to` (ISO dates, or null when none was filed) and, when known, `campaign_units_affected` (the whole campaign, all makes, models and years). `recalls.build_dates` names the source, the snapshot date and how many listed campaigns have dates.

A date must be a real `YYYYMMDD` calendar date from 1950 to next year; a begin date after its end date drops both. Nothing is filled in. When the manufacturer filed several ranges for one campaign, make, model and year (24 rows in the November 17, 2026 snapshot), the earliest start and latest end are shown with `manufactured_range_note`. The range describes the campaign, not this VIN: the VIN has no build month (it is on the door-jamb label), and the report never says the vehicle is or is not affected.

Coverage in the November 17, 2026 snapshot (newest report November 12, 2026): 148,357 vehicle campaign rows (campaign + make + model + model year), 101,947 (69%) with at least one date. Manufacturers stopped filling these fields for most recent campaigns: model years before 2000 90%, 2000-2009 79%, 2010-2014 77%, 2015-2019 65%, 2020 and later 25%. 259 rows had a begin date after the end date and 38 values were not real dates; both are dropped.

## FuelEconomy.gov matching (rewritten 17 November 2026)

FuelEconomy.gov rates configurations, not VINs, and its model names carry drive, powertrain, body and trim words (`F150 Pickup 4WD`, `Camry HEV AWD SE/XLE`, `Ioniq 5 RWD (Long Range)`). The old lookup asked the web service's menus for the vPIC model name and needed a single answer, so of 160 decoded government test vehicles (see below) it found 42 and returned nothing for the rest; 8 of the 42 were the wrong configuration (six front-wheel-drive listings for all-wheel-drive cars, the gasoline front-wheel-drive Corolla Cross for the hybrid AWD, the plain Tiguan listing for a Tiguan S).

`scripts/import-fueleconomy.py` (`python3 scripts/import-fueleconomy.py [--refresh]`) downloads FuelEconomy.gov's public-domain vehicle table and test-group table (`vehicles.csv.zip` 2.2 MB, `emissions.csv.zip` 0.3 MB, cached in `operations/free-data/fueleconomy/` with their Last-Modified dates) and builds `data/fueleconomy.db` (16.2 MB) atomically: a failed build keeps the old index. Column names are the CSV's, which are also the web service's field names. Empty cells stay unknown. The November 4, 2026 files gave 50,647 configurations for model years 1984-2027 and 28,171 configuration-to-test-group links (FuelEconomy.gov lists test groups from model year 2004; none yet for 2026-2027); 87 test-group rows named no configuration. When the index is missing, or has no rows for that year and make, `lib/epa.mjs` falls back to the web service (menus, then at most 12 configuration details, each checked).

`lib/fueleconomy-match.mjs` matches in this order and lists every step in `match_basis`:

1. Model name: the EPA model must be the VIN's model followed only by drive, powertrain, body, door, weight-series and configuration words (`4WD`, `Hybrid`, `Pickup`, `Truck`, `5-Door`, `1500`, `T150`, `Long Range`, `Twin Motor`, `Classic`), a bracketed note, or words from the VIN's own trim (`X1 xDrive28i`). `Corolla Cross` is not a `Corolla`, `Camry Solara` is not a `Camry`. Infiniti's `x` means all-wheel drive (`M37` → `M37x`); a trailing `MPV`/`SUV` in vPIC's model is dropped (`Kicks MPV`). Retries, in order: the series merged into the name (MINI `Countryman` + series `Cooper S` → `Cooper S Countryman`); the trim as the model (BMW, Mercedes-Benz: `E300 4MATIC`, `ML350 4matic`; a trim with a model number need not share EPA's base model); the series as the model (MINI); a sister-model prefix (vPIC `Corolla Matrix` → EPA `Matrix`); a sub-name EPA does not list (vPIC `Versa Note` → EPA `Versa`, `Captiva Sport` → `Captiva`: never exact, always said); an electric version under its own name for an electric or plug-in VIN only (`F-150 Lightning`, `Fusion Energi`, `S60 T8 AWD Recharge`); and the sub-brand as the make (vPIC `TOYOTA` / `Scion xD`, EPA `Scion` / `xD`).
   Then: the weight series must agree when vPIC states it (`1/2 Ton`, `1500`; a 2500 is never matched to the 1500 listing), and the Ram 1500 and 1500 Classic, both vPIC model `1500`, are told apart by assembly plant (Warren: Classic; Sterling Heights: the new truck; 4 of 4 and 8 of 8 NHTSA test trucks agree).
2. Powertrain: an electric, plug-in or hybrid VIN only ever gets that kind; a mild hybrid may be listed by EPA as gasoline and is said so.
3. Engine size, rounded to 0.1 L, must agree. Cylinders must agree unless the size already does (vPIC gives the 2015 Colorado 2.5 L six cylinders; EPA lists it with four, and the result says so).
4. Drive, transmission kind and speeds, turbo, battery size, doors and the trims vPIC lists are checked when the decode gives them. Drive also comes from the trim or series (`4Motion`, `GLE350-4M`, `SH-AWD`, `sDrive30i`, `xDrive`; when the decode's drive and its trim disagree neither is used, and vPIC's `2WD/4WD` counts as unknown) and from two motors on an electric car. Battery size also comes from Nissan's `BAT:62kw` engine note. Version words the decode states pick EPA listings: `Non-Performance` / `Dual Motor - Standard` (not the Performance listing), a trim's `LR` / `Long Range`, wheels written in the trim (`with 20"`), each only when every trim alternative vPIC lists says the same. The powertrain kind (flex-fuel or gasoline listing) is chosen after these checks: a flex-fuel all-wheel-drive VIN gets EPA's gasoline AWD listing rather than the flex-fuel FWD one. A configuration that differs only in these is shown as `closest`, with each difference in `match_basis` and `summary`; when EPA lists the VIN's drive only under trim names (`Prologue AWD Elite`, `Prologue AWD Touring`), those are shown as closest instead. When only another engine size fits every other attribute the VIN gives (an Acura `TL SH-AWD` decoded as 3.5 L; EPA's all-wheel-drive TL is the 3.7 L), one of the two decode fields is wrong and both configurations are shown. A Lexus decoded with another model number than its engine (trim `350`, 2.5 L) gets the numbered listing with its engine (`NX 250`) as closest, said so.

Results keep the old fields and add `match`, `summary`, `match_basis`, `epa_model` and `unit` (MPGe for electric vehicles). For plug-in hybrids `ev_range` is now the all-electric range (EPA's `rangeA`, e.g. 37 mi for the 2022 Escape PHEV) and `total_range` the gasoline-plus-electric range (`range`, 520 mi); before, `ev_range` carried the total:

- `match: 'exact'`: one configuration fits every attribute the VIN gives (`available: true`).
- `match: 'closest'`: the nearest configuration; `summary` starts "closest EPA configuration" and says what differs (`available: true`).
- `match: 'multiple_configurations'`: several configurations fit, with different combined ratings, and the VIN does not say which. Nothing is picked: `available` stays false with `reason: 'ambiguous_variant'`, and the result carries `mpg_range`, `configurations` (each with its own figures, EPA link and a plain-words `label` of what sets it apart), `separated_by`, `configuration_count`, and the test groups all of them share. Summary: "27-29 mpg combined across 3 EPA configurations of this model; the VIN does not say which: 6-speed manual or 6-speed automatic; gasoline or flex-fuel". What separates them, in plain words: transmission ("6-speed automatic or 5-speed manual"), drive, engine size and turbo, powertrain, engine features EPA notes for some only ("with or without direct injection", "with or without cylinder deactivation"), start-stop, EPA's listing words and wheel notes ("Long Range or Standard Range", "20-inch wheels"), electric range, regular or premium fuel, or "EPA rates the same configuration more than once".
- `match: 'same_rating'` (added in the second pass): several configurations fit and all have the same combined rating, so that figure is given (`available: true`, `combined_mpg`; `city_mpg` and `highway_mpg` only when they agree too), with `configurations`, `separated_by` and a summary such as "18 mpg combined for both EPA configurations this VIN fits, so the figure holds whichever it is (they differ in 5-speed automatic or 6-speed manual)". `closest: true` when none fits every detail the VIN gives.
- Not matched: `not_found` (no EPA model name fits), `no_matching_variant` (the model is listed but not with this engine or powertrain; `match_basis` says what EPA does list), `heavy_duty_not_rated` (a pickup, van or chassis cab over 8,500 lb GVWR named as a 2500/3500/HD series: EPA fuel economy labels do not cover them).

Measured on 160 vehicles whose VINs are already public: the seven example VINs, one test-fixture VIN, and 152 vehicles NHTSA bought for its crash and compliance tests (from the tire-placard research set), model years 2003-2025, 32 makes, 21 pickups, 20 hybrids, 5 plug-in hybrids and 14 electric vehicles. 60 were used while building the matcher; 100 were held out until it was done:

| Set | Old: found | Old: several / none | New: exact | New: several configurations | New: closest | New: not matched |
|---|---|---|---|---|---|---|
| Built with (60) | 18 (30%) | 12 / 30 | 38 (63%) | 19 (32%) | 2 (3%) | 1 (2%) |
| Held out (100) | 24 (24%) | 13 / 63 | 65 (65%) | 32 (32%) | 1 (1%) | 2 (2%) |

Unmatched: the 2016 Nissan Versa Note (EPA lists only `Versa` for 2016, which also covers the sedan, so it is not shown; since the second pass it gets the Versa listings as a closest range) and two heavy-duty pickups (2013 Silverado 2500, 2021 F-250). Twenty results (11 exact, 3 closest, 6 several) were checked against FuelEconomy.gov's own page for each configuration (28 pages): every figure and EPA model name agreed. One doubtful: vPIC decodes the 2024 Equinox EV test vehicle as front-wheel drive, the NHTSA test record says all-wheel drive, so the result follows the decode (108 MPGe, FWD; AWD is 96). The 2019 Ram 1500 (new body) also lists the `1500 Classic` configuration because vPIC calls both `1500` (since the second pass, the assembly plant separates them).

### Second pass: more rules, measured against NHTSA's own descriptions (17 November 2026)

NHTSA's crash-test records describe each tested vehicle in their own words ("2013 Toyota Venza LE AWD 4-Dr SUV") and, in most reports, a data sheet with engine size, cylinders, transmission and speeds. That is evidence independent of the VIN decode, so the second pass measured not only how often a configuration is found but whether it is the right one. 1,714 further NHTSA test vehicles were decoded (vPIC batch decode, 6.4 MB); 500 were used to find rules (set A) and 1,214 were held out until the rules were done (set B); the 160 above are the regression set (R). A result is inconsistent when the configuration (or, for a range, every configuration) contradicts NHTSA's description in drive, powertrain, engine size, cylinders, transmission or speeds. NHTSA's lab sheets are themselves often wrong (a 3-cylinder EcoSport listed with 4 cylinders, a 6-speed MDX with 5 speeds, a "CVT" gasoline Fusion), so every inconsistency was checked by hand: evidence wrong, doubtful, or a real error.

| Set | Exact | Same rating | Several | Closest | Not matched | One figure given | Real errors | Real + doubtful |
|---|---|---|---|---|---|---|---|---|
| A (500) before | 307 (61.4%) | - | 160 (32.0%) | 6 (1.2%) | 27 (5.4%) | 62.6% | 4 of 423 checkable (0.9%) | 7 (1.7%) |
| A after | 325 (65.0%) | 39 (7.8%) | 119 (23.8%) | 6 (1.2%) | 11 (2.2%) | 74.0% | 0 of 439 | 3 (0.7%) |
| B (1,214, held out) before | 699 (57.6%) | - | 399 (32.9%) | 15 (1.2%) | 101 (8.3%) | 58.8% | 11 of 1,011 (1.1%) | 15 (1.5%) |
| B after | 721 (59.4%) | 125 (10.3%) | 285 (23.5%) | 12 (1.0%) | 71 (5.8%) | 70.7% | 6 of 1,039 (0.6%) | 10 (1.0%) |
| R (160) before | 103 | - | 51 | 3 | 3 | 66.2% | 1 of 123 | 3 |
| R after | 107 | 9 | 41 | 1 | 2 | 73.1% | 1 of 124 | 3 |

Raw inconsistency before hand-checking: A 4.5% → 3.4%, B 3.5% → 3.0%, R 4.9% → 4.8%. Five fixes were found while running B (vPIC `2WD/4WD`, the powertrain kind chosen after the checks, drive versions under trim names, trim alternatives that disagree, never another weight series), so B is not strictly held out for those. Every remaining real error comes from a vPIC decode field: drive decoded wrong (2013 Venza twice, 2012 Juke, 2018 Armada, 2023 Ioniq 6, 2024 Equinox EV) or a mild hybrid not flagged (2012 Regal eAssist). A range is shown rather than trusting the decode only when the decode contradicts itself; a single wrong field that agrees with everything else cannot be seen.

25 results the new rules changed were checked against FuelEconomy.gov's page for each configuration (31 pages): 24 agreed in model name and figures (for plug-in hybrids the gas-only figure, the electric range and the total range); one was wrong, a 2012 Ram 2500 matched to the Ram 1500 listing, and is fixed (now `heavy_duty_not_rated`). That error was invisible to the NHTSA comparison, which does not check the weight series.

Tried and dropped: vPIC's wheel size field (it disagreed with the tested car's tire size in 5 of 50, so it is not used to narrow; wheel sizes written in the trim are); turbo from trim words ("2.5T": every such VIN already had vPIC's turbo flag); the EPA test group vPIC gives for Volkswagen and Audi (the remaining ranges share one test group); EPA's `baseModel` as a pool of candidates (Grand Cherokee L and Range Rover Sport share base models with other lines).

What still leaves a range (445 results across the three sets): transmission 58% (the VIN almost never says automatic or manual), EPA version and listing words 17% (battery, charger, wheels, Performance), drive 15%, start-stop 8%, engine 8%, flex-fuel 7%, the same configuration rated twice 6%. Not matched (84): 41 heavy-duty trucks (correct), 28 names EPA lists differently or not at all (VinFast VF 8, Nissan Ariya, Lexus RX without its number, 2025 BMW X3, the 2025 Cadillac Optiq, which EPA lists from 2026), 13 models listed without the decoded engine, and 2 from a make the index lacks (CODA; the web service is asked in production).

### Transmission: automatic assumed, the owner can say manual (owner rule, 17 November 2026)

Transmission is the largest reason a range is left (58% of the 445 above), and the VIN almost never says automatic or manual, but every owner knows. So when the configurations a VIN fits include both an automatic and a manual listing, the decode gives no transmission, and the ratings differ, the report assumes an automatic (`lib/transmission-choice.mjs`):

- The automatic side's figures are given by the usual rules (one configuration: `exact`/`closest`; several: `same_rating` or a range). The result is marked: `assumed: {transmission: 'automatic'}`, `summary` starts "Assuming an automatic transmission (the VIN does not say)", `transmission_choice` holds `chosen`, `basis` (`assumed`, `request` or `owner_stated`), the `label`, `options`, how transmissions were classified, the configuration counts and the test groups all configurations share (`efids_all`; the EPA test-vehicle block uses those, not the assumed side's). The manual side is in `alternatives: [{for_transmission: 'manual', ...}]` with its own figures.
- Classification: EPA's continuously variable (`AV`), dual-clutch and automated-manual (`AM`) and conventional (`A`, `S`) listings count as automatic, since the owner drives each with two pedals and a selector; only EPA's `Manual` listings count as manual. EPA does not list CVTs or dual-clutch boxes as a separate owner choice from the automatic, so they are not split further (a range among them stays a range).
- Nothing changes when the decode states a transmission (it always wins, also over a stated choice), when only one side is listed, when a listing has no transmission, or when every configuration has the same combined rating.
- The owner can say "Mine is a manual" (or confirm the automatic) on the fuel card. Signed in with the vehicle saved: stored with the saved vehicle (`saved_vins.owner_details`, JSON `{transmission}`, added by a migration that keeps existing rows; `PUT /api/user/vins/{id}/details`). Signed in, not saved: kept for the visit with an offer to save the vehicle with it. Signed out: in the browser's local storage next to the recent reports (`vin-owner-details`), never sent. The label then reads "Manual transmission, as you said (the VIN does not say)" and prints on the car sheet; the fuel card, the car sheet and the comparison table all use it. The server-rendered `/{VIN}` page has no per-visitor state, so it gives the default with the manual figure.
- API and MCP: `GET /api/vin/{vin}?transmission=manual|automatic`, the same on `/api/vin/{vin}/fuel`, and the `transmission` argument of the MCP `decode_vin` tool. The report cache holds only the default; a stated choice is applied per request (`applyTransmission`), so one caller's choice never reaches another.

Measured on the three sets above (1,874 VINs, `owner-choices-2026-11-17/transmission/measure.txt` in the research folder):

| Set | Several before | Choice applies | One figure under the assumption | Several with no one figure, before → after | Automatic right (NHTSA's test vehicle), where the choice applies | Automatic right, every VIN without a decoded transmission |
|---|---|---|---|---|---|---|
| A (500) | 119 | 68 | 54 (50 one configuration, 4 same rating) | 119 → 65 | 22 of 27 (81.5%) | 175 of 186 (94.1%) |
| B (1,214) | 285 | 147 | 116 (102, 14) | 285 → 169 | 46 of 69 (66.7%) | 432 of 464 (93.1%) |
| R (160) | 41 | 18 | 17 (17, 0) | 41 → 24 | 8 of 9 | 60 of 61 (98.4%) |
| All | 445 | 233 (52.4%) | 187 (80.3%) | 445 → 258 | 76 of 105 (72.4%) | 667 of 711 (93.8%) |

Where the choice applies the model is sold with a manual, and there the automatic is right for 72% of NHTSA's test vehicles whose records name a transmission (128 of the 233 records name none). NHTSA's test purchases are not a sample of cars on the road, so this is not an estimate of how often the assumption is right for owners. That is why the assumption stays labelled until the owner states the transmission.

## EPA test vehicles (added 17 November 2026)

[EPA's Test Car List](https://www.epa.gov/compliance-and-fuel-economy-data/data-cars-used-testing-fuel-economy) lists the vehicles manufacturers tested for fuel economy certification, one file per model year (1998-1999 zipped CSV, 2000-2016 CSV, 2017-2026 XLSX; 30 files, 34.8 MB). `scripts/import-epa-test-cars.py` reads the three column layouts (short names 1998-1999; coded names such as `CL_NM`, `GBE_CID_MSR`, `TRNS` to 2009; named columns from the 2009 late release on) into `data/epa-test-cars.db`. Identical configurations (one row per test: city, highway, US06...) are stored once. Values outside plausible ranges become null and are counted per file: EPA uses placeholders such as displacement 0.001 or 99.999 for electric vehicles, axle ratio 0 and N/V 999. The November 17, 2026 build read 106,363 rows into 32,822 configurations; 3,251 displacement, 162 axle-ratio, 146 horsepower and 592 N/V values were placeholders or out of range.

Reports carry `epa_test_vehicles`: rated horsepower (a range when the matched rows differ), transmissions, axle ratios, equivalent test weight, test groups, carlines and `drives_as_tested` (EPA's drive field describes the test; all-wheel-drive models are often listed as 2-wheel drive). The match is, in order:

1. `epa_test_group`: the EPA test groups (`efid`) of the FuelEconomy.gov configuration the report matched (or shared by all the configurations a VIN fits), in the same model year, or the most recent earlier year (up to three back) when the certification was carried over (said in `match_basis`). A test group's first character is its model-year letter; for carried-over certifications FuelEconomy.gov writes this year's letter (2024 CR-V `RHNXT02.0PWC`) where the list keeps the tested year's (`PHNXT02.0PWC`), so when the exact group is not listed the other eleven characters (the engine family) are compared, and `match_basis` names both.
2. `closest_test_configuration`: same model year and make (before 2010 the list names the manufacturer, so General Motors, Ford, Chrysler, Toyota, Honda, Nissan, Fuji Heavy Industries, Mercedes-Benz and BMW stand for their makes), the model name (a retry with its first word when nothing matches, e.g. `BOLT` for Bolt EV), engine size within 0.11 L (or electric), then transmission, gears and drive when the VIN decode gives them and some test vehicles fit. `match_basis` lists every step applied or skipped, and the note says "Closest EPA test configuration".

They are the manufacturer's test vehicles for the engine family, not this car. The full report's engine card shows rated horsepower and tested axle ratios with that wording; the car sheet shows rated power only when vPIC has no horsepower. For hybrids and plug-in hybrids (vPIC electrification level, or the EPA configuration's hybrid type) the block carries `hp_note`, and both places say plainly that EPA's figure is the engine's rating, not the combined system output of the engine and electric motor(s): the 2024 CR-V hybrid's test vehicles list 145 hp, the engine alone. With the new FuelEconomy.gov matching, six of the seven example VINs join by test group (2015 F-150 2.7 4WD: 325 hp, axle 3.55; 2013 Model S 60 kWh; 2016 Outback 2.5: 175 hp; 2017 Bolt EV: 200 hp; 2024 CR-V hybrid AWD: 145 hp engine rating; the 2012 Passat 2.5, whose two configurations share their groups) and the 2003 Accord V6 gets the closest test configuration (240 hp, 5-speed automatic, axle 4.43; FuelEconomy.gov lists test groups from 2004). Over the 160 test vehicles above, the join by test group went from 28 (12 of 60, 16 of 100: the old matcher's results, exact groups only) to 125 (48 of 60, 77 of 100); the new matching alone gives 100, the engine-family comparison the other 25. Of the 135 results with test groups, the other 10 groups are not in the Test Car List for that year or the three before (two appear only in later years, which are not used); those fall back to `closest_test_configuration`.

## Parts content and origin (AALA, added 17 November 2026)

The American Automobile Labeling Act (49 CFR Part 583) makes manufacturers report, per carline and model year, the share of US/Canadian parts content (by value), the other major source countries, the final assembly countries and the countries of origin of the engine and transmission. NHTSA publishes them as PDF tables only ("alphabetical" reports). `scripts/import-aala.py` reads the newest edition found for model years 2020-2027 (8 files, 2.0 MB; the NHTSA listing page refuses scripted requests, so the file links are kept in the script) with pdfminer.six character positions into `data/aala.db`:

- left-hand cells go to the nearest of the Manufacturers / Makes / Carlines headers; origin cells to the header column whose printed span contains them;
- a cell printed between two origin columns (common in the 2020-2024 layout, which prints second countries in the gaps) could belong to either, so both columns are left empty for that row and listed in `unreadable`; the percentages, which have their own columns, stay;
- a cell printed over two lines joins its row; when the row's own line already holds text for that column, the extra line may be the neighbour's and the column is left unreadable (a carline in that position rejects the row);
- two US/Canada percentages in one row, percentages over 100, or a missing carline, make or US/Canada percentage reject the row (kept in a `rejects` table with its cells);
- country codes are decoded only with the country list printed in the same file (they change meaning: `CN` is Canada, `CH` China, `DE` Denmark, `SW` Sweden); codes a file does not list stay as printed.

| Model year | Rows | Rejected | Rows with an unreadable origin column |
|---|---|---|---|
| 2020 | 584 | 31 (5.0%) | 97 |
| 2021 | 506 | 14 (2.7%) | 102 |
| 2022 | 492 | 22 (4.3%) | 81 |
| 2023 | 422 | 31 (6.8%, mostly Ford rows with no percentage in the March 2023 edition) | 29 |
| 2024 | 525 | 12 (2.2%) | 67 |
| 2025 | 548 | 1 (0.2%) | 0 |
| 2026 | 489 | 0 | 0 |
| 2027 | 53 (early edition) | 0 | 0 |

Accuracy check: the same parser read NHTSA's "by percentage" edition of the same date for MY2024 and MY2020 (the same data, other row order and neighbours). MY2024: all fields agree for all 468 carlines found once in both files. MY2020: 423 of 427 agree; the 4 that differ are Jaguar rows whose printed values differ between NHTSA's two files. US/Canadian percentages agreed in every compared row. MY2020 is therefore included; `--years 2021-2027` leaves it out.

Reports carry `parts_content` for those model years: same model year and make, the carline name (drive, body and hybrid words aside; otherwise the closest names, `match: closest_carline`, preferring carlines whose extra words are the VIN's trim), then narrowed by hybrid or not, drive and the VIN's plant country when some rows fit. Every remaining version is returned (identical printed rows once, with `listed_times`), with `rows_note` when more than one fits. The full report shows a "Parts content and origin" card after Manufacturing. Of the seven example VINs only the 2024 CR-V is in a covered year: CR-V AWD assembled in the United States, 60% US/Canadian parts, Japan 15%, in two listed versions (engine and transmission from the United States, or from Japan); the report does not say which applies to the car.

## Production and theft, historical (added 17 November 2026)

NHTSA publishes final theft rates for each passenger-vehicle line under the theft prevention standard (49 CFR Part 541) as "Final Theft Data" notices in the Federal Register: thefts of a model year's vehicles reported to the FBI's National Crime Information Center during the same calendar year, the line's production for the model year as manufacturers reported it to the EPA, and thefts per 1,000 produced. `scripts/import-theft-rates.py` finds the notices with the Federal Register API, caches their XML (20 notices, 1.2 MB) and reads the tables (both the five- and six-column layouts) into `data/theft-rates.db`. A newer notice for the same model year replaces an older one (MY2007 was published twice). Federal Register XML starts in 2000 and the notices for MY2011, MY2013 and MY2014 print no table, so the index covers **model years 1998-2010 and 2012**: 3,070 lines, none rejected. Six rows print a rate that differs from thefts / production x 1,000 by more than rounding (for example the 2012 Toyota Corolla); they are kept as printed and flagged `printed_rate_differs`. The all-lines total is printed for MY2012 only.

Reports carry `production_theft` for those model years: the matched line(s) with production, thefts, rate, rank (1 = highest rate) and the Federal Register document. The line must carry the vehicle's make (as a prefix such as `LEXUS ES` or `ACURA 3.2 TL`, or through the reporting manufacturer, such as HONDA for `ACCORD`). An exact name gives `match: line_name`; anything else is `closest_line_name` with every step in `match_basis`: a body or drive word dropped (`OUTBACK WAGON`, `RANGER PICKUP`), one name of a slash pair (`LEGACY/OUTBACK`, `CAMRY/SOLARA`), an engine size inside the name, a BMW series (`325i` in line `3`) or a Mercedes class (`C 230` in `203 (C-CLASS)`). A different line that only contains the name (Cherokee vs Grand Cherokee) is never used. The full report shows the figures in a "Production and theft (historical)" card after Manufacturing, labelled as figures for the whole line. Of the seven example VINs, two are in covered model years and both match exactly: 2003 Honda Accord (427,660 produced, 499 thefts, 1.1668 per 1,000, rank 115 of 217) and 2012 Volkswagen Passat (95,583, 107, 1.1194, rank 57 of 211). Full-size pickups such as the F-150 were not subject to the standard in these years and have no line.

## VIN recall repairs: links only (decided 18 November 2026, live since 27 November 2026)

mcp.vin does not check whether one vehicle's recall repairs are done, and it does not ask any manufacturer about a
VIN. Owner decision after the terms review of 18 November 2026: the makers' VIN lookups are offered to owners on
their own sites, so mcp.vin links to them instead of reading them. Until then the server read the recall lookups of
Ford, GM, Honda and Acura, Nissan, Mopar, Tesla, Subaru, Volkswagen, Audi, Land Rover and Jaguar; that code
(`lib/recall-status.mjs`, `lib/manufacturer-recalls.mjs`, `lib/more-manufacturer-recalls.mjs`,
`lib/mopar-recalls.mjs`, `lib/manufacturer-description.mjs`) is deleted, not switched off. No manufacturer host
appears in `lib/` except as a link target in `lib/recall-links.mjs` (enforced by `tests/no-maker-requests.test.mjs`).

Every report keeps the `recall_status` key, now a link block (also alone at `GET /api/vin/{vin}/recall-status`,
`VinClient.recallStatus(vin)`, CLI `recall-links`, MCP `vin_recall_status`):

```json
"recall_status": {"vin": "1FTEX1EP4FFD06976", "scope": "vin", "vin_specific": true, "available": false,
  "reason": "manufacturer_link_only", "checked_by_mcp_vin": false, "maker": "Ford",
  "manufacturer_lookup_url": "https://www.ford.com/support/recalls-details/1FTEX1EP4FFD06976/",
  "manufacturer_page_url": "https://www.ford.com/support/recalls/", "vin_prefilled": true,
  "nhtsa_lookup_url": "https://www.nhtsa.gov/recalls?vin=1FTEX1EP4FFD06976", "nhtsa_vin_prefilled": null,
  "verification_url": "https://www.ford.com/support/recalls-details/1FTEX1EP4FFD06976/",
  "open_count": null, "completed_count": null, "recalls": [], "note": "..."}
```

`open_count` and `completed_count` are null: unknown, never zero. `recalls` (the report's other key) still lists
NHTSA's campaigns for the make, model and year. `?recall_wait` (REST) and `recall_wait` (MCP `decode_vin`) are
accepted and ignored: there is nothing to wait for.

The website's recall card, the car sheet's row and the comparison table show the campaigns, then "Check this VIN on
Ford's recall page" (new tab) and "Check on NHTSA", and say that mcp.vin shows the model year's campaigns and only
the maker or NHTSA can say whether this exact car's repairs are done. Where the maker's page does not take the VIN
from a link, a "Copy VIN" button sits beside it. Printed: "Not checked by mcp.vin. Check this VIN at
ford.com/support/recalls or nhtsa.gov/recalls."

The link table (`lib/recall-links.mjs`). The VIN is put in a link only where a public page is shown to read it from
the address: `in_use` = the former lookup read the maker's own page at that address (24 October to 18 November
2026); `browser_1118` = the vin-links browser check of 18 November 2026 (PR #34); `page_code` = the plain page,
opened once on 18 November 2026, reads the VIN from its address in its own script. Every other page is linked plain
and the reader types the VIN. No maker endpoint was called to build or test this table.

| Make (vPIC) | Page | VIN in the link | Basis |
| --- | --- | --- | --- |
| Ford, Lincoln, Mercury | ford.com/support/recalls | yes (`/support/recalls-details/{VIN}/`) | in_use |
| Tesla | service.tesla.com/en-US/vin-recall-search | yes (`?VIN=`) | page_code |
| Honda | mygarage.honda.com/s/recall-search?brand=honda | yes (`&vin=`) | browser_1118 |
| Acura | mygarage.honda.com/s/recall-search?brand=acura | yes (`&vin=`) | browser_1118 |
| Subaru | subaru.com/recalls.html | yes (`?vin=`) | browser_1118 |
| Hyundai | autoservice.hyundaiusa.com/campaignhome | yes (`?vin=`) | browser_1118 |
| Chevrolet, Buick, GMC, Cadillac, Pontiac, Oldsmobile, Saturn, Hummer, BrightDrop | experience.gm.com/ownercenter/recalls | no | |
| Toyota, Lexus, Scion | toyota.com/recall | no | |
| Kia | owners.kia.com/us/en/recalls.html | no | |
| Nissan | nissanusa.com/owners/recalls-vin.html | no | |
| INFINITI | infinitiusa.com/owners/recalls-vin.html | no | |
| Chrysler, Dodge, Jeep, Ram, Fiat, Alfa Romeo, Plymouth | mopar.com/en-us/my-vehicle/recalls/search.html | no | |
| Volkswagen | vw.com/en/owners-and-services/about-my-vehicle/recalls.html | no | |
| Audi | audiusa.com/en/recalls/ | no | |
| Land Rover | landroverusa.com/ownership/vin-recall.html | no | |
| Jaguar | jaguar.com/en-us/jdx/ownership/vin-recall.html | no | |
| Mercedes-Benz | mbusa.com/en/recall | no | |
| Mazda | mazdausa.com/owners/recalls | no | |
| BMW | bmwusa.com/safety-and-emission-recalls.html | no | |
| Lucid | lucidmotors.com/recalls | no | |

Other makes (Volvo, MINI, Genesis, Mitsubishi, Porsche, Polestar, Rivian and the rest) get NHTSA's link only
(`maker: null`, `vin_prefilled: null`). The make comes from the decode; the WMI is used only when the decode has no
make, and WMIs shared by two makes (Nissan and INFINITI) are left out.

NHTSA's link is `https://www.nhtsa.gov/recalls?vin={VIN}`. Whether NHTSA's page reads `vin` from its address is
not confirmed (`nhtsa_vin_prefilled: null`; NHTSA documents `?nhtsaId=` and `?make=` links); at worst the page opens
with an empty VIN box. NHTSA's [interactive VIN lookup](https://www.nhtsa.gov/recalls) identifies unrepaired
recalls, but excludes completed repairs and has age, manufacturer and timing limitations.

### NHTSA's complaint list: `pending`

NHTSA's `complaintsByVehicle` sends a model year's whole list at once: 1-2 MB of JSON for a common model, which took 17.3 s for a 2020 Ford Escape, 5.0 s for a 2017 Honda CR-V and 6.4 s for a 2003 Honda Accord (from the web server, 2026-11-18; time to first byte, so NHTSA's own time). It used to be awaited with the rest under a 10 s timeout, so the Escape's list always failed and its report was never cached. Now (`modelYearComplaints` in `lib/reports.mjs`) one request per make, model and year runs at a time, shared by every report and `GET /api/vin/{vin}/complaints`, for up to 30 s; successful lists are cached 6 hours. The report is assembled without waiting for it and waits up to the same budgets (2 s website and REST, 6 s MCP; comparisons wait). Still arriving, `complaints` is `{"available": false, "pending": true, "reason": "lookup_in_progress", "count": null, "complaints": [], "summary": null, "status_url": "/api/vin/{vin}/complaints", "note": ...}`: unknown, never zero. When the list arrives the complete report is built and cached for the next request. The server-rendered VIN page (`/{vin}`) no longer waits for the list (it leaves the complaint count out of its description while pending). The website shows "Loading NHTSA's owner complaints…" and fills the card and the car sheet's row in place from `status_url`; printed while pending they say the list had not arrived. In MCP output a pending list says to call `decode_vin` again (there is no complaints tool). With the local complaint copy installed ([local NHTSA data](nhtsa-local-data.md)) the list is read from the server's copy instead (0.2 ms median, 34 ms at most for 400 model years on the storage server; a whole report 0.2 s, 27 November 2026), so it is not pending; the wait and `pending` apply only when NHTSA's API is asked: the copy missing or out of date, or `NHTSA_COMPLAINTS_FIRST=live`.

## Owner facts on the car information sheet (checked 16 November 2026)

- **Tire pressures, tire sizes, load index.** FMVSS No. 110 (49 CFR 571.110 S4.3) puts the
  recommended cold pressures and original tire sizes on the Tire and Loading Information
  placard on the driver's side B-pillar. No federal dataset publishes them per VIN:
  vPIC's 145 variables include only wheel diameter, number of wheels and TPMS type; EPA
  and Canadian specification records have no tire fields. The sheet shows the wheel
  diameter and TPMS type when vPIC has them and leaves write-in fields for the placard.
  Above those fields it shows the placard values of a vehicle NHTSA tested (crash or compliance test), the
  closest match by model year and version, with the match stated in words (next section).
- **Fuse layout, oil, fluids, towing.** These are in the copyrighted owner's manual. (The
  usable fuel tank of NHTSA's test vehicle is shown, labelled: see `test_vehicle_specs` below.)
  The sheet links to the maker's official manual library and copies nothing.
  Verified with a plain request: Chevrolet, GMC, Buick and Cadillac `manuals-guides`,
  Toyota, Honda and Acura MyGarage, Nissan. Ford and Tesla refuse scripted requests;
  their pages are confirmed in search results only. No Subaru or Lexus library is listed.
- **Dimensions.** Transport Canada's model-variant specifications (via vPIC) are shown
  on the sheet, labelled as not VIN-specific, with the credit "Contains information
  licensed under the Open Government Licence – Canada" and a link to the licence
  (https://open.canada.ca/en/open-government-licence-canada); the research page and
  the `vehicle_dimensions` result (`attribution`, `licence_url`) carry the same credit. Some model names differ from vPIC's
  ("Bolt EV" is "BOLT 4DR HATCHBACK"), so an empty lookup is retried once with the first
  word of the model and the matched record names are printed.


## NHTSA test-vehicle tire placard (`tire_placard`, added 17 November 2026)

- **Source.** NHTSA's vehicle crash-test database (`nrd.api.nhtsa.dot.gov`, public, no key)
  lists every NCAP and FMVSS compliance test with its report PDFs on `nrd-static.nhtsa.dot.gov`.
  Data Sheet No. 1 of each report copies the test vehicle's Tire and Loading Information
  placard: recommended tire size front and rear, cold pressure front and rear in kPa, load
  index and speed symbol. The test vehicle's VIN is printed in the same report.
- **Second source: compliance test reports (`source: "nhtsa_compliance_test"`, added 17 November
  2026).** NHTSA's Office of Vehicle Safety Compliance publishes its FMVSS test reports on
  `static.nhtsa.gov/odi/ctr/`. The FMVSS 110, 138 and 537 reports copy the same placard block
  ("Tire Size: Front P235/55R18 ; Rear ... Tire Inflation Pressure: Front 220 kPa (32 psi)"), the
  certification label and the test vehicle's VIN. They pass the same validation, vPIC decode of the
  test vehicle's VIN (the decode's year and make must equal the report's), match kinds and wording.
  Such a row has no crash `test_no`; it is linked by its report number ("NHTSA compliance test
  report 639465"; newer numbers look like `110-2360530-TEST`). Scanned reports without a text layer
  are skipped, never OCRed. A variant seen in both sources is one row with the other report listed;
  where both sources cover the same model, year and size the compliance kPa equalled the crash
  report's in 71 of 74 overlaps (the 3 others: 240 against 241.3 kPa on a 2014 Jeep Patriot, a
  rounding; a 2011 Camry with no trim against a Base trim, 220 against 230 kPa).
  Hand check: 20 compliance reports, 0 wrong values.
- **Build (offline, not at request time).** The research pipeline downloads each report once,
  extracts the data sheet text, deletes the PDF, and keeps the matched lines as evidence. Each
  test vehicle's own VIN is decoded with vPIC `DecodeVINValuesBatch` to get the key: vPIC make,
  model and model year, the same names a decoded VIN gets on this site. Rows are rejected (and
  listed for review, never fixed by hand; a confirmed misprint is corrected, see below) when a size is malformed (a load-range letter such as
  `LT265/70R18E` is kept as printed), a pressure is missing or
  outside 180-420 kPa (620 for LT tires), the report disagrees with itself, the VIN fails its
  check digit, or the VIN's model year differs from the report's. Two reports for the same
  vehicle that agree give `confidence: high`; one report gives `normal`; two that disagree are
  excluded. Reports agree when they give the same psi (248 and 250 kPa are both 36 psi; the first
  report's kPa is shown as printed). Versions of one model year (4x2 and AWD, two trims) are compared only with themselves:
  two versions with different pressures are two rows, not a disagreement.
- **Correct when verifiable (owner rule 17 November 2026).** A misprint is corrected only when it has a
  clear mechanical cause and an independent check confirms the corrected value; otherwise the row stays
  rejected and is listed for review with its suspected cause. Causes: a psi value printed under a kPa
  heading; the tire's own sidewall maximum printed in the cold-pressure row or the placard row; a digit
  glitch in a size ("254/70R18" where every other row says 245/70R18; one deleted or swapped digit giving
  a valid size); a pressure with a dropped digit; front and rear swapped. Checks: the same report prints
  the value elsewhere (placard row against cold-pressure row, "Tire Size on Vehicle"), or another report
  of the same test vehicle (same VIN), or of a tested vehicle of the same model generation and version
  (same make, model and powertrain, model years within 2, same wheelbase within 1% or the same year, same
  tire sizes), prints it. A corrected pressure is always one printed in that report or in another report
  of the same vehicle, never computed: with no informative row, only a second report of the same test
  vehicle can supply it. Each correction is stored with the row (`corrections`: field, rule, what was
  printed, the corrected value, what confirmed it and a plain-words note), and the sheet says "Corrected
  from a misprint in NHTSA's report" with the note and links on screen. Results on the complete set: 7
  tire-row corrections (4 sidewall maximum in a pressure row, 2 psi under a kPa heading, 1 size digit
  glitch; 6 confirmed by the same report, 3 by a same-generation report), 5 of them now used as second
  reports (2025 Land Cruiser, 2024 Blazer EV, 2020 Atlas Cross Sport, 2018 Titan, 2012 SRX); the 2012
  Pilot and 2013 Compass ones join a report that disagrees with them or a different tire size, so those
  vehicles stay excluded. 10 reports whose two pressure rows differ only in rounding (same psi) are no
  longer called inconsistent. 12 suspected misprints stay rejected for review (no second row or report
  confirms them). "2285/65R17" and "2353/65R18" are in FMVSS 135 brake reports, which give no tire rows.
  Leave-one-out before and after on the 2,128 vehicles whose own values did not change: tire size right
  75.0 -> 75.3%, front pressure 82.1 -> 82.4%, rear 81.3 -> 81.6%, wrong answers 11.5 -> 11.3%, 6.5 -> 6.3%,
  7.3 -> 7.1%. The admitted reports also exposed conflicts that exclude 4 previously shown rows (2012 CR-V,
  2012 Pilot, 2013 Compass, a 2013 Ram 1500 version): another test vehicle of the same version printed a
  different tire size or pressure.
- **Complete set (17 November 2026).** 1,728 of 1,729 main-queue crash reports and all 538 extra NCAP side and
  pole reports processed (one main-queue test could not be fetched): 1,242 rows (1,131 from crash reports, 111
  from compliance reports) for 1,062 make/model/year/powertrain keys, 2,279 reports used, 321 rows rejected
  (before corrections: 1,245 rows, 2,270 reports, 331 rejected). Older data
  sheets (2005-2012) print the cold pressure in five more labelled forms ("221 kpa FRONT; 207 kpa REAR",
  "Cold Pressure (from tire placard - kPa)* 210 210", a wrapped label, "210 kPa 210 kPa", and a row whose
  table states kPa); 24 of their values were read by hand against the reports, 0 wrong. Left empty on
  purpose: Karco 2010-2011 sheets whose text layer separates the values from their labels (18 reports), and
  sheets with two cold pressures, "(2 persons)" and "(max)" (13). The extra side and pole reports are in:
  where NHTSA's test vehicles of one version and year carried different tire sizes (wheel options, or a
  misprint; 103 rows since the corrections) those rows stay excluded. Keeping them when every report confirms its size was tested by
  the accuracy test below and dropped: of the 82 vehicles it added, 17 got the right size, 23 a set with it,
  41 a wrong one. Rejected after the accuracy test's hand check: a passenger-tire placard pressure of 290 kPa
  or more equal to the tire's own sidewall maximum on both axles, from a single report (a copied maximum: a
  2012 Elantra printed 300/300 kPa for both; two other 2012 Elantras print 220). psi is kPa / 6.894757 rounded; reports print kPa.
- **Shipped file.** `data-src/tire-placards.jsonl` (+ `.meta.json`) is the cleaned list.
  `python3 scripts/import-tire-placards.py` validates every row (sizes, ranges, psi/kPa
  agreement, NHTSA report URL, confidence rules) and atomically writes `data/tire-placards.db`;
  one bad row fails the whole import. `lib/tire-placards.mjs` reads it.
- **Matching: closest match, stated (owner rule 17 November 2026).** Same vPIC make and model,
  case- and space-insensitive and nothing else (`F150` does not match `F-150`). Every vehicle
  shown carries `match {kind, tested_model_year, vin_model_year, year_gap, differences,
  generation_check}` and the sheet says it in words. Kinds, closest first:
  1. `exact`: same model year, and no visible difference in trim, series, body, drive or
     electrification between the two vPIC decodes ("Same model year.");
  2. `nearest_model_year`, same version: another tested year within `MAX_YEAR_GAP` (2), the
     nearest one; on a tie (one year older, one newer) both are shown ("NHTSA tested the 2023
     model (yours is 2025). Tires and pressures can change between years.");
  3. `different_variant`: same model year, but a visible difference, listed;
  4. `nearest_model_year` that also differs in version;
  5. a nearest year whose Transport Canada wheelbase differs from the VIN year's (likely another
     generation) is not used at all (since the accuracy test below; before, it was ranked last). When
     only such years were tested the block says `reason: "other_generation_only"`.
  Only the closest kind present is returned; among equally close vehicles the matching rules below keep
  the ones that match the VIN, or all of them (the set) when nothing separates them. Values are never estimated, blended or averaged:
  each is one tested vehicle's printed value. The generation check (`generation_check`:
  `same_wheelbase`, `different_wheelbase`, `unknown`; `null` for the same year) compares the
  Transport Canada wheelbases (via vPIC `GetCanadianVehicleSpecifications`, the sheet's dimension
  source, cached one hour) of the two years; when the tested year has no record it uses the
  wheelbase NHTSA measured on the test vehicle (within 15 mm same, over 30 mm different). It only
  runs when no exact match exists. Transport Canada has no records yet for many 2026 models, so
  `unknown` is common for the newest years.
- **Reach (`MAX_YEAR_GAP` = 2), re-measured 17 November 2026 on the full main crash-report set**
  (1,248 tire rows, 2,094 capacity rows; `scripts/measure_stability.py`, `scripts/stability_wheelbase.py` in
  the research folder). Share of pairs of tested vehicles of one model with equal values, by year gap:

  | gap | bare tire size | cold pressures | usable fuel tank (within 1 L) |
  |---|---|---|---|
  | 1 year | 195 of 338 (58%); same trim 86 of 109 (79%) | 212 of 338 (63%); same trim 74 of 109 (68%) | 405 of 626 (65%); same trim 137 of 192 (71%) |
  | 2 years | 167 of 323 (52%); same trim 55 of 74 (74%) | 184 of 323 (57%); same trim 51 of 74 (69%) | 400 of 728 (55%); same trim 86 of 136 (63%) |
  | 3 years | 128 of 313 (41%) | 160 of 313 (51%) | 363 of 750 (48%) |

  Split by the generation check (wheelbase NHTSA measured on both vehicles, within 15 mm): same
  wheelbase 1-2 years apart agreed in 60-83% of pairs (tank 82-83%); different wheelbase in 8-40%. So a
  different-wheelbase year is a weak match, and a 2-year gap with an unknown generation agrees about half
  the time. Settled by the accuracy test below: reach stays 2 years, and a year with a different wheelbase
  is no longer used.
- **How a VIN is matched: the accuracy test (17 November 2026, owner request).** Every NHTSA test vehicle
  in the index (2,382 VINs) played a visitor: its own reports were held out, its own VIN's vPIC decode went
  through the site's lookup, and what the sheet would show was compared with that vehicle's own printed
  values (research folder `scripts/loo_eval.mjs`; Transport Canada wheelbases offline, so the generation
  check is rarer than on the site). Right = equal (tire size ignoring load index; pressure within 1 psi;
  tank within 1 L; weights within 1%); set = several values shown, the right one among them.

  | field (all vehicles) | before: right / set / wrong / nothing | after: right / set / wrong / nothing |
  |---|---|---|---|
  | tire size | 73.2 / 5.7 / 11.3 / 9.8% | 74.9 / 3.5 / 11.6 / 10.0% |
  | cold pressure, front | 80.7 / 3.1 / 6.5 / 9.8% | 82.0 / 1.5 / 6.6 / 10.0% |
  | fuel tank | 84.3 / 4.2 / 6.1 / 5.4% | 84.7 / 3.7 / 5.8 / 5.8% |
  | payload | 69.0 / - / 17.4 / 13.6% | 70.2 / - / 15.6 / 14.2% |
  | seating | 82.0 / - / 4.1 / 13.9% | 81.9 / - / 3.6 / 14.5% |
  | GVWR | 67.3 / - / 19.7 / 13.1% | 61.5 / - / 7.0 / 31.5% (another version's GVWR withheld) |

  Rules added (each keeps, among equally close tested vehicles, those that match the VIN, only when some
  do and some do not; gain = right-share lost when the rule alone is removed): tires: fewest visible
  differences (+0.3 size, +0.3 pressure), vPIC wheel diameter against the tested tire's rim (+0.3, +0.2),
  engine displacement and cylinders (+0.5, +0.3), cab type (+0.1, +0.2); capacities: cab (+0.4 payload,
  +0.3 GVWR, wrong -0.6 / -0.3), engine (wrong -0.2 payload), vPIC GVWR class against the tested vehicle's
  printed GVWR (+0.1 / +0.2, wrong -0.2 / -0.3); tank: fewest differences, GVWR class. Withheld: GVWR and
  GAWR of another version (it was right 39-40% of the time). Shown as a set: payload, seating and GVWR
  when equally close vehicles differ. Tried and dropped: the same features as version differences (they
  push a same-year vehicle below a nearest-year one: as many losses as gains); doors and plant (no gain);
  cab and engine for the tank (more wrong single values than right ones). What no rule can fix: in about
  9% (size) to 15% (GVWR) of cases no tested vehicle within reach had the vehicle's own value.

  Accuracy per kind of match after the rules (share of vehicles shown a value that got the right one; the
  sheet and the API's `accuracy` quote these):

  | match | tire size | pressures | fuel tank | payload | seating | GVWR |
  |---|---|---|---|---|---|---|
  | exact (1,136 vehicles shown tires) | 92% | 96% | 92% | 87% | 98% | 93% |
  | same year, other version (398) | 74% | 84% | 86% | 68% | 92% | withheld |
  | other year, same version (272) | 75% | 84% | 87% | 70% | 92% | 71% |
  | other year, other version (114) | 54% | 70% | 91% (22 vehicles) | 67% | 84% | withheld |

  Reach, settled by the same test: allowing years 2 apart (not just 1) adds 4.9% of vehicles at about 76%
  right (size; pressures 78%, tank 79%); years 3 apart would add 1.6% at about 13% (pressures 35%, tank
  about 33%), so `MAX_YEAR_GAP` stays 2. A year
  whose wheelbase differs is dropped: in NHTSA's repeat tests 1-2 years apart with a different measured
  wheelbase the tire size agreed in 31% of pairs, pressures 41%, tank 20%, payload 26%, GVWR 6% (same
  wheelbase: 70, 70, 83, 46, 60%). A hand check of 26 same-version errors found 0 extraction errors and 3
  report errors, now rejected (above); 5 were a test-harness error (sizes printed with a space before R,
  fixed before the numbers above); the other 18 are real differences between tested vehicles of one
  version (option wheels, load ranges, cab and drive). Missing values here are not tested or not indexed. Research notes: `LOO_PLAN.md`,
  `data/loo/handcheck_loo_verdicts.json`.
- **Powertrain guard.** vPIC gives gasoline and battery-electric versions one model name (the
  2025 Silverado EV test truck decodes as `Silverado`, with LT tires at 420 kPa). Each row keeps
  its test vehicle's class from vPIC `FuelTypePrimary` + `ElectrificationLevel`
  (`battery_electric`, `not_battery_electric`; hybrids and plug-ins are not battery-electric;
  `unknown` when vPIC gives neither, as for some 2013 decodes). A test vehicle whose known class
  differs from the decoded VIN's is never shown; if that leaves nothing, the block says
  `reason: "other_powertrain_only"`.

- **Meaning.** These are the values of the one vehicle NHTSA tested, not of the decoded VIN.
  The owner's own door placard governs; it can differ by year, trim and tire size. No match
  within reach means not tested or not indexed, never zero (`reason: "no_close_match"`).
  `available: false` means the index was not present. The index holds cars, SUVs, pickups, minivans and vans
  only (no motorcycle or trailer among its 1,242 placards, checked 28 November 2026), so a motorcycle, trailer or
  off-road vehicle gets `available: true`, `reason: "no_close_match"` and no vehicles (or
  `no_vehicle` when its decode has no model); for those the `note`, the car sheet and the Tires tab point to the
  vehicle's tire information label and owner's manual instead of a door pillar (since 1.8.0).
- **Corrections.** "Doesn't match your door placard?" on the sheet (screen only) posts the
  reader's own tire sizes, cold pressures and fuel tank (gal or L) with an optional note to
  `POST /api/placard-corrections` (5 a minute per address, validated, length-capped). Stored in
  `vin.db` table `placard_corrections` with what the VIN decodes to, the test vehicles shown and
  their match kind, the VIN's first 11 characters only, and the time; no IP address, no account;
  kept up to one year. Never shown to other readers and never applied automatically; listed for
  review at `GET /api/admin/placard-corrections` (ADMIN_KEY). Privacy policy: "When you send a
  placard or fuel tank correction".
- **Refresh.** NHTSA adds tests every model year. Re-running the research pipeline and the
  importer picks them up; nothing is fetched by the site itself.

## NHTSA test-vehicle capacities and weights (`test_vehicle_specs`, added 17 November 2026)

- **Source.** The crash reports' Data Sheet No. 1: certification label GVWR and GAWR front/rear
  (unit as printed; a value printed without a unit is kept only when it is plausible as kg against
  the measured axle weights), the seating table, vehicle capacity weight (payload), usable
  capacity of the standard (and optional) fuel tank, and the weight as delivered per axle (curb
  weight with fluids, before dummies and ballast). Built by the research pipeline's Stage A
  extractor; each field records its extraction method, and a field failing a plausibility rule
  (GVWR against the measured weight and twice it, GAWR sum against GVWR, kg/lb agreement, ranges,
  no tank on a battery-electric vehicle; since 17 November also a tank under 28 L on a car that is not a
  plug-in, or outside 0.015-0.09 L per kg of measured weight: two reports printed gallons under a litre
  heading) is left out. Since 17 November a unit mix-up is corrected when it is verifiable (owner rule):
  pounds printed under a kg heading or the reverse, for GVWR and each GAWR separately, is corrected when
  exactly one reading (which of the printed units to flip) sits inside the bands accepted vehicles occupy
  (GVWR 1.1-1.9 times the measured weight, axle ratings each above the measured axle weight and together
  0.95-1.4 times the GVWR; 99% of the 1,500+ accepted vehicles: 1.18-1.70 and 0.97-1.26) while the printed
  one fails them; US gallons under a litres heading when the tank as printed is under 28 L or under 0.015 L
  per kg and the gallon reading fits. Results: 62 field corrections on 24 reports (48 pounds labelled kg,
  12 kg labelled pounds, 2 gallon tanks: the 2011 Malibu's 16.3 gal, the 2022 Tundra's 32.2 gal; among them
  the Accent, Rogue, XC90, A6, RX 350, Soul, Mirage, Sportage, Expedition, Focus RS, Murano and one Silverado
  front axle). Every one passes the plausibility check; 60 also agree with the GVWR class vPIC decodes from
  the test vehicle's VIN and 31 with another tested vehicle of the same generation and version (within 1%).
  Each keeps `unit` (the unit the printed number really is) and a `correction` record; the sheet notes it.
  6 label sets with no unique reading stay excluded for review (2019 Blazer, 2019 Corolla, 2020 Explorer,
  2025 S60, 2025 Fiat 500e, a Beetle printing 1 lb). In the leave-one-out test, 20 of the 22 recovered GVWRs
  equal what the closest other tested vehicle prints (the 2 others: a 2015 Mirage against a 1,370 kg
  neighbour), and GVWR right on unchanged vehicles went 61.5 -> 61.8% with wrong answers unchanged at 7.0%.
  Hand check: the printed lines of all 24 reports were read against the corrected values. Hand check: 30 reports
  stratified by lab, test type and year, 10 more out of sample for the shown fields, and 20
  server-extracted reports (3 wrong values of 779 on the first pass, all fixed and re-checked
  across every report).
- **Compliance reports.** The FMVSS 110/138/537 reports add GVWR and GAWR (kg, checked against
  the printed lb within 2%), the occupant and cargo weight from the placard (= vehicle capacity
  weight) and the seating total (no per-row split; shown as the total alone). One test vehicle
  (one VIN) often has several compliance reports: they form one row, `field_reports` names the
  report(s) that printed each value, every report is linked, and a value two reports print
  differently is left out (2 cases). They list no fuel tank.
- **Stopping distance (full report only, not on the one-page sheet).** The FMVSS 135 brake
  compliance report prints the cold-effectiveness stop from 100 km/h (pedal force 65-500 N,
  limit 70 m), lightly loaded and at GVWR: `test_vehicle_specs.stopping_distance` gives the closest
  tested vehicle's values in metres as printed and feet converted, with its match and report.
  The report page shows it under the safety ratings ("Brake test of an NHTSA test vehicle (FMVSS
  No. 135)"), labelled as one vehicle's compliance test, not a rating and not this VIN. Every one
  of the 44 lightly loaded and 38 GVWR values was read by hand against its printed row. The
  measured maximum speed is kept in the API (`maximum_speed_kmh`), not displayed.
- **Shipped file.** `data-src/test-vehicle-specs.jsonl` (+ `.meta.json`), one row per crash
  report or per compliance-tested vehicle (`source` says which).
  `npm run import:test-vehicles` (= `python3 scripts/import-tire-placards.py`) rebuilds
  `data/tire-placards.db` with both tables in one atomic step; one bad row fails the import.
- **Matching.** The closest-match rule above, preferring a tested vehicle with the same
  electrification (none, hybrid, mild hybrid, plug-in hybrid, battery-electric) as the VIN. The
  sheet shows one vehicle (the best match; with more of the capacity fields first) in "Size and
  weight": fuel tank, payload, seating capacity, GVWR, GAWR, and curb weight as delivered with its
  front/rear split, in lb and kg, linked to the report. When equally close tested vehicles print
  different payload, seating or GVWR values and no matching rule separates them, every value is shown
  with its vehicle (`values_differ`; "926 lb or 992 lb ... NHTSA's equally close test vehicles differ").
  GVWR and GAWR come only from a tested vehicle of the same version: from another version they are
  withheld (`withheld`, with the reason), because another version's GVWR was right in only about 4 of
  10 cases in the accuracy test.
- **Fuel tank.** From the closest tested vehicle that lists a tank (it can be another report than
  the capacities, for example when the closest vehicle is a compliance test; the sheet then links
  the tank's own report). Always one tested vehicle's printed usable standard tank, litres converted to US
  gallons with the litres kept (`gallons = L / 3.785411784`), never averaged. Not an exact match:
  "Fuel tank (best guess)" with "From NHTSA's 2023 test vehicle (yours is 2025); tank size can
  differ by year, trim and options." When the tested vehicle's electrification differs from the
  VIN's (or the VIN's is unknown) no tank is shown and the sheet says why. Two equally close tested
  vehicles with different tanks are both shown; an optional tank listed by the report is named;
  when this model's tested vehicles list more than one tank size, they are listed with their years.
- **Not shown.** Crash results (injury measures, crush, post-test observations) are extracted into
  a research dataset only; NCAP star ratings are not in these reports and are not derived.

## NHTSA test-vehicle photos (`photos`, added 18 November 2026)

Replaces the IMAGIN.studio renders (they were served under IMAGIN's demo customer id, which mcp.vin had no licence
for, and had started returning an "Access error" image).

- **Source.** NHTSA's vehicle crash-test database: `get-multimedia-files/<test>` lists every photo the test lab
  took, with the lab's own file name (`originalFileName`); the files are on `nrd-static.nhtsa.dot.gov` (`photos/vehdb/...`,
  newer tests `vehdb/<test>/photos/...`). Public, no key, a US government work. NHTSA's showroom images
  (`static.nhtsa.gov/images/vehicles/...`) are not used: they are likely licensed stock photos.
- **Which photos.** Only the file name says what a photo shows, so `scripts/nhtsa_photo_select.py` reads it and
  keeps a photo only when the name is clearly the whole car before the test ("Pre-Test Left Front 3-4 View",
  "As-Delivered Left Rear 3-4 View", "Right Front 3-4 View, As Received") or after it ("Post-Test Left Side View").
  Anything else is never used: labels, placards, dummies, seats, belts, interiors, underbody, engine bay,
  barriers, impactors, close-ups, and camera file names (IMG_1234.jpg). Per test it keeps up to three views
  before the test (front three-quarter, side, rear three-quarter) and the one view after the test that shows
  the damage (frontal test: front three-quarter; side and pole: the struck side; rear: rear three-quarter).
  The lab's "impact for web" stills are recognised but not kept (most are 222 x 127 thumbnails).
  Rules were checked by eye on contact sheets of 57 tests from all five labs (Calspan, Karco, MGA, TRC,
  Medical College of Wisconsin), model years 2007-2025; `tests/nhtsa_photos_test.py` holds real names as cases.
- **Images.** Downloaded once on a build server (never by visitors' browsers or the web server),
  `scripts/build-nhtsa-photos.py`: one connection, one request a second, stops on HTTP 429/5xx or three 403s in a
  row. Each photo is resized to WebP fitting 960 x 720 (q74) and 320 x 240 (q70), metadata stripped, and served by
  mcp.vin from `data/nhtsa-photos/<test>/<stem>-960.webp` / `-320.webp`. Photos narrower than 640 px are left out.
- **Matching.** The `test_vehicle_specs` closest-match tiers, stricter: never a tested vehicle with another body
  style, cab or door count; another model year only when Transport Canada lists the same wheelbase for both years
  (`unknown` is not enough). A photo before the test is required for anything to show. Crash views come from the
  same tested model year (NHTSA uses a separate car for each test), one per test kind (frontal, side, pole, rear),
  at most three. `photos` is `null` when nothing qualifies, and the site shows no photo area.
- **Labelling.** Every photo names its test car (`tested_as`), its NHTSA test and phase, links NHTSA's report for
  that test, and says "Not this vehicle; trim, colour and equipment may differ."
- **Shipped files.** `data-src/test-vehicle-photos.jsonl` (+ `.meta.json`) from `scripts/nhtsa-photo-manifest.py`;
  `npm run import:test-vehicles` adds table `photos` to `data/tire-placards.db`, dropping any photo whose files are
  missing from `data/nhtsa-photos/`. The image folder is not in git.
- **Coverage (18 November 2026).** Of the 2,202 crash tests the site can match, 1,840 have photos (1,819 also a
  view after the test): 7,308 photos, 511.6 MB of WebP for both sizes. By tested model year: 2011-2024 88-99% of
  tests; 2005-2010 0-38% (the labs named files by camera number then, so nothing is used); 2025 55% and 2026 0%,
  because NHTSA's photo host answered HTTP 502 for the newest tests during the build (218 photos of 59 tests
  left out; the build is resumable). Of 1,617 VINs of cars listed by US dealers (a traffic proxy, mostly 2026-2027
  models), 9% get photos from the same tested model year; in a seeded sample of 100 of those VINs from model
  years 2016-2025, with the site's real Transport Canada generation check, 57 got photos (6 exact, 8 same year
  in another version, 43 a nearest year of the same generation).

## VIN decoding: NHTSA's decoder, run locally (added 18 November 2026)

VINs are decoded by mcp.vin's own copy of NHTSA's vPIC decoder instead of NHTSA's live API, so decoding does not
depend on vpic.nhtsa.dot.gov and the rules can be corrected where they are wrong. Code: `lib/vpic-local.mjs` (the
interpreter), `lib/nhtsa.mjs` (local first, live fallback), `scripts/import-vpic.py` (the dataset),
`data-src/vpic-rule-fixes.jsonl` (rule fixes), `docs/vpic-rule-fixes.md` (what they change).

- **Data.** NHTSA publishes its whole vPIC database every month ("Standalone vPIC database",
  `https://vpic.nhtsa.dot.gov/downloads/vPICList_lite_YYYY_MM.plain.zip`, PostgreSQL edition: table data plus
  NHTSA's decode functions). `scripts/import-vpic.py` reads the dump without a database server and writes
  `data/vpic.db`: only the decode tables (patterns and schemas per WMI and model-year range, elements and their lookup
  lists, make/model, engine-model patterns, unit conversions, vehicle-spec patterns, defaults, check-digit
  exceptions, error codes, and the 8.8 million-row valid-character table folded to one string per WMI and year).
  Release 2026_11: 96.5 MB (17.8 MB as `.xz`), built in about 5 minutes. The file is not in git; it is built on the
  storage server and copied to the web server (deploy steps below). NHTSA's decode functions are fingerprinted:
  when a release changes any of them the build stops until the interpreter has been reviewed against the new code.
- **Interpreter.** `lib/vpic-local.mjs` reproduces `spvindecode`, `spvindecode_core` and `spvindecode_errorcode`
  step by step (model-year passes, pattern ranking, engine-model patterns, conversions, vehicle-spec patterns,
  defaults, error codes 1-14 and 400, check digit) and returns the live API's `DecodeVinValues` shape (the same 154
  keys). It is pure lookup: no network. About 4 ms per VIN on a phone, 2 ms on the storage server.
- **Parity with NHTSA.** With NHTSA's own rules (the `pristine` view) the interpreter gives exactly what NHTSA's
  decode function gives: on the PostgreSQL edition of release 2026_11, every element of every decode agreed for all
  25,073 VINs compared (see "Parity" below). Against the live API (4,073 cached answers, no new calls):
  3,449 agree on all 154 keys; every other difference is the live API's data, not the algorithm: names whose case or
  spelling differ with the same ids, a plant name, the valid-character cache on 4 VINs (the PostgreSQL edition agrees
  with us), and the order of multi-valued notes (the live API's order follows no column).
- **Fallback to the live API** (`decode_source.fallback_reason`): the dataset is missing or unreadable, the local
  decode failed, the WMI is not in the release (`wmi_unknown`: a manufacturer registered since), nothing decoded the
  model (`no_model`: patterns submitted since), or the model year is later than the release's year
  (`model_year_newer_than_release`: 2027+ for release 2026_11). The last one is measured: patterns of a model year
  still being submitted change most between releases; in release 2026_11, 9.9% of the patterns of schemas starting
  with model year 2027 (93% for 2028) changed in the 30 days before the dump, against 2.8% for 2026 and under 1% for
  2025 and older. If the live API then fails, the local decode is returned with `live_api: "failed"`. Batch decodes
  send only the VINs that need it in one live request and match answers by VIN. `VPIC_LOCAL_DB=off` turns the local
  decoder off (tests); a path replaces `data/vpic.db`.
- **Provenance.** Every decode carries `decode_source`: `source` (`mcp_vin_vpic_local` or `nhtsa_vpic_api`),
  `vpic_release` (`2026_11`, or `live`), `rules` (`nhtsa_with_mcp_vin_rule_fixes` or `nhtsa`), the number of rule
  fixes in the dataset, whether one changed this VIN, and the fallback reason. The report's
  `provenance.specifications` names the decoder and release.

### Rule fixes (owner decision 18 November 2026)

Where NHTSA's rules are wrong, mcp.vin fixes the rules themselves, not the decode output: a fix is an edit of NHTSA's
own rule rows (change a pattern's value, narrow its VIN keys, remove a wrong row, add a narrower row on NHTSA's own
keys), so the interpreter stays a plain interpreter and the fixed rules decode every VIN they cover, not only the
VINs that were checked.

- **The changeset.** `data-src/vpic-rule-fixes.jsonl`: one reviewed entry per fix with the release it was written
  against, each original NHTSA row exactly (table, id, schema, keys, element, value), the edit, any NHTSA row the fix
  relies on (`premise`), the kind of fix (`wrong_value`, `narrower_key`, `wrong_row`, `missing_rule`), the decode
  errors it corrects, the reason, the NHTSA lab reports, and regression `checks` (NHTSA test VINs with the official
  and the fixed value of every field the fix changes). Where a VIN pattern does not encode a field, the fix removes
  NHTSA's value rather than asserting another (none of the current 26 needed that: in every case the VIN positions,
  or NHTSA's own neighbouring rows, separate the versions).
- **Build.** `scripts/import-vpic.py` applies the changeset to a fresh copy of each release. An entry is applied only
  when every row it names is still exactly as written (and its new rows do not collide with NHTSA's); otherwise
  nothing of it is applied and the build reports it (`RULE FIX NEEDS REVIEW`, exit status 4, `needs_review` in
  `rule_fix_entry`). Each applied edit is recorded with the original row in `rule_fix`.
- **NHTSA's rules stay available.** The interpreter can decode on NHTSA's pristine rules (`rules: 'pristine'`, the
  recorded edits undone in memory). Parity is always proven on the pristine view, and it is the same as a file built
  without fixes (25,073 VINs compared, 0 differences).
- **What a reader sees.** When a fix changes a value for a VIN, the decode is decoded twice and every differing field
  is listed in `vpic_rule_fixes.changed` (`field`, `official_value`, `value`, `fix_ids`) with the fixes' reasons and
  evidence. The report's `vehicle`, `engine` and `transmission` carry the fixed value; `raw_nhtsa` stays NHTSA's
  official decode; `decode_checks` marks the field `corrected` with basis `mcp_vin_rule_fix` ("mcp.vin rule fix")
  and keeps NHTSA's value as `original`. Live-API decodes (fallbacks) get no rule fixes and say so
  (`sources.rule_fixes.status: "not_applied"`).
- **The current fixes.** 26 fixes, 34 row edits, written for the 33 confirmed errors of the decode audit of 17
  November 2026 whose field is not seats or GVWR (drive 9, transmission speeds 11, cylinders 4, engine size 2,
  electrification 3, transmission type 1, body 3): see `docs/vpic-rule-fixes.md` (generated by
  `scripts/vpic-rule-diff.mjs`), which doubles as the error report for NHTSA. Every changed value was checked
  against the 2,418 NHTSA test vehicles: the fixes change 44 of them, and every changed value agrees with the
  vehicle's lab record where the record states it. On a sample of 25,073 VINs (synthesised from the release's
  patterns, plus cached decodes) they change 67 VINs.
- **Monthly refresh check.** `scripts/check-vpic-rule-fixes.mjs` decodes each fix's test VINs: `ok`,
  `needs_review` (NHTSA changed a row the fix names), `official_changed` (NHTSA's rules no longer give the value the
  fix was written against: NHTSA may have fixed it) or `fix_not_effective`.

### Monthly refresh

Run on the storage server (it holds PostgreSQL for the parity check; the phone is not used), detached:

    setsid nohup scripts/vpic-refresh.sh 2026_12 /root/vpic-local > /root/vpic-local/refresh-2026_12.log 2>&1 &

It downloads the release, builds `vpic.db` with the rule fixes, checks the fixes, restores the dump into PostgreSQL
and compares our interpreter (NHTSA's rules) with `spvindecode` on 20,000 VINs synthesised from the release's
patterns plus the NHTSA test vehicles when `data/decode-evidence.db` is present (25 VINs per statement: larger
statements run out of PostgreSQL lock memory; failed VINs are retried alone and listed if they never run clean). The
run fails if the comparison covered fewer VINs than PostgreSQL decoded. It then writes the readable rule diff and
`vpic.db.xz`, and ends with `SUMMARY.txt` and `DONE` (or `FAILED`). Review the summary: parity must be complete, and every fix
not `ok` needs a decision (rewrite it against the new rows, or drop it when NHTSA fixed the error). Then, with the
owner's go: copy `vpic.db.xz` to the web server, `xz -d` it next to the old file and rename it to `data/vpic.db`
(the server reopens the file within a minute when it changes; no restart needed), and commit the regenerated
`docs/vpic-rule-fixes.md`. There is no cron job.

### Parity

Measured on release 2026_11 on 18 November 2026 (`scripts/vpic-parity.mjs`). The interpreter has two flavours of the
few places where NHTSA's two editions differ: `semantics: 'mssql'` (the default, used by the site) behaves like the
live API, which runs on SQL Server (NULLs sort last in descending orderings, decimal arithmetic truncates like SQL
Server's decimal type), and `semantics: 'pg'` behaves like the PostgreSQL edition. The decode rules are the same.

- **NHTSA's PostgreSQL edition (`spvindecode`, NHTSA's own decode function), `pg` semantics, NHTSA's rules.**
  25,073 VINs: 20,000 synthesised from the release's patterns (WMI, model keys, model-year code, plant, serial; 95%
  with a correct check digit), 4,073 VINs from cached live decodes, and about 1,000 mutated copies of those to reach
  the error codes. Every element of every decode agrees: 25,073 of 25,073, both for a file built without fixes and
  for the fixed file read on NHTSA's rules (`rules: 'pristine'`); 0 local failures. In the first pass PostgreSQL itself
  could not decode 6,528 VINs ("out of shared memory": 200 VINs in one statement fill its lock table); all of them ran
  clean at 25 VINs per statement, so none is left out. The refresh's own check (2,096 VINs) agreed on all.
- **The live API, `mssql` semantics** (4,073 cached answers, no new calls). 3,449 agree on all 154 keys. Every
  difference on the other 624 is the live database or presentation, not the algorithm:
  - the same lookup value with a name in different case or spelling: 440 field values (fuel injection type 163,
    battery type 115, model 85, entertainment system 39, and 38 in 11 other fields);
  - the order of multi-valued text: 184 (notes 114, other restraint info 42, other engine info 28); the live API's
    order follows no column, and the values are the same;
  - a plant name that differs between the cached live answers and the release: 28 (26 Jeep VINs read "Toledo
    Assembly Complex-North" live and "Toledo North Assembly" in the release, 2 differ in case);
  - the error code of 4 VINs, from the live API's valid-character cache: 3 get error 4 here and 0 live, 1 gets 0
    here and 3 live. NHTSA's PostgreSQL edition of the same release agrees with us on all 4.
- **Speed.** About 4.4 ms per VIN on the phone and 2 to 5 ms on the storage server (depending on load), against
  several hundred ms for a live API call.

## Decode checks (`decode_checks`, added 17 November 2026)

The VIN decode (NHTSA vPIC) describes a VIN *pattern*, not the vehicle, and is sometimes wrong. `decode_checks`
checks it field by field and never hides NHTSA's value: the report's `vehicle`, `engine` and `transmission` blocks are
the decode (NHTSA's rules plus mcp.vin's reviewed rule fixes, above), `raw_nhtsa` and each field's `original` are
NHTSA's official values; the checks sit beside them, and the matchers (fuel economy, EPA test cars, parts content, NHTSA test-vehicle
tires and capacities) use the checked values. Code: `lib/decode-checks.mjs`, `lib/decode-epa.mjs`,
`lib/decode-report.mjs`. No manufacturer record is read (since 18 November 2026; see "VIN recall repairs: links
only").

- **How often vPIC is wrong (audit of 17 November 2026).** The VINs of 2,454 vehicles NHTSA bought and tested
  (crash and compliance tests, model years 2005-2026) were decoded with vPIC and compared with the data sheet in
  NHTSA's own report; every disagreement was settled with a third source (EPA's configurations for the model year,
  the manufacturer's VIN record, measured weight against EPA test-weight classes, a second record in the same
  report) or left unresolved. Confirmed vPIC error rate, with a 95% interval: drive type 11/1,344 = 0.8%
  (0.5-1.5%); engine displacement 0.2%; cylinders 0.3%; electrification 0.3% (mild hybrids decoded as plain
  gasoline: 5 of 43 Buicks); transmission type 0.1-0.6%; transmission speeds 12/351 = 3.4% (2.0-5.9%, all model
  year 2016 or later, mostly a speed count carried over from an earlier year); body class 0.2%; seats 4.8%; GVWR
  class 0.7%; make, model and model year 0. vPIC leaves fields blank far more often than it is wrong: drive 25%,
  transmission type 63%, speeds 72%, seats 67% of these vehicles. In the same audit the lab record was wrong about
  as often as vPIC on some fields (13 cylinder misprints), which is why no single lab value corrects anything.
- **Evidence, strongest first** (`precedence`): `owner` (values the reader states; reserved for the owner
  choices), `mcp_vin_rule_fix` (a reviewed
  fix of NHTSA's rule for this VIN pattern, above: `corrected`, with NHTSA's value kept), `nhtsa_test_vehicle_pattern`
  (NHTSA lab records of test vehicles with the same VIN pattern), `vpic_decode`, `assumption` (EPA lists only one
  value for the model year).
- **NHTSA test-vehicle evidence.** `data-src/decode-evidence.jsonl` (built offline by the audit, imported with
  `npm run import:decode-evidence` into `data/decode-evidence.db`): 2,418 test vehicles in 1,643 VIN patterns
  (543 with two or more vehicles), the values NHTSA's lab recorded (drive, engine size, cylinders,
  electrification from the test title, transmission type and speeds, seating capacity and GVWR from the
  certification label, measured weight) and the test numbers and report links. Values the audit found to be lab
  misprints or parser misreads (52) are withheld with the reason. A VIN pattern is positions 1-8, 10 and 11.
  A vehicle never counts as evidence for itself.
- **Statuses per field.** `confirmed` (a source agrees); `corrected` (an mcp.vin rule fix, two or more
  test vehicles that agree and none that differ, or one test vehicle whose value EPA lists when it does not list
  vPIC's); `doubtful` (test vehicles differ, one test vehicle differs and EPA lists both, EPA lists no such value
  or combination for the model year, vPIC says "2WD/4WD", or an impossible combination: an electric car with
  cylinders or a manual, an engine size outside 0.2-1.3 L per cylinder, a measured weight above the GVWR class);
  `filled` (vPIC blank: from a test vehicle, or from EPA when it lists only one drive, or only one kind of hybrid,
  for the model year); `unverified`; `unknown`. Each field keeps `original` (vPIC's text), `shown`, `basis`,
  `rule`, `note`, `evidence` (test numbers and report links, what EPA lists) and `candidates` for a doubt. GVWR
  varies with options inside a pattern, so a GVWR difference is only noted unless two test vehicles agree, and is
  never corrected.
- **What the matchers use** (`matching`): `checked_value` for corrections and most fills; `widened` for a doubt
  (the field is dropped, so fuel economy returns the range of the configurations that fit); `official_value`
  otherwise. Held-out tests showed two kinds of evidence too weak to narrow a match, so they are shown but not
  used by the matchers: a drive or transmission filled from a single pattern's test vehicles (often a base-model
  guess), and an engine size or cylinder count EPA does not list under the model's name (EPA names some versions
  separately, such as the CTS-V). A value EPA lists only under another name carrying the model's ("Shelby GT500
  Mustang") is not called unlisted.
- **Held-out accuracy.** A third of the VIN patterns (787 test vehicles) was held out and checked with evidence
  from the other vehicles of the same pattern, never their own record. Corrections: 12 fixed (cylinders 3,
  electrification 3, seats 6), 0 broke a right value. Of the 13 vPIC errors in engine size, cylinders,
  electrification and speeds, 6 were corrected, 6 marked doubtful and 1 missed; of 20 seating errors 6 were
  corrected, 4 marked doubtful; the 3 GVWR class errors were missed. Doubts on a right value: 2. Fills: drive
  119 of 121 right (EPA's only drive 42 of 42; with no pattern evidence at all, 101 of 101), engine size 2/2,
  cylinders 94/94, speeds 138/138, seats 181/182, transmission 173/175. Fuel economy on the held-out vehicles:
  exact matches 493 to 499, wrong single figures or ranges 26 to 25 of 622 checkable. On the 40 test vehicles
  whose decode was wrong in a field the fuel matcher reads: exact 9 to 25, errors 10 to 7 of 36.
- **Coverage.** Pattern evidence exists for few VINs outside NHTSA's own test fleet: on 1,617 VINs of cars listed
  for sale by US dealers (a sample weighted to new 2025-2027 vehicles), 3.1% had a test vehicle with the same
  pattern (6.1% of used cars). EPA cross-checks reached 87.5% of them. The checks marked at least one field on
  16.1% (filled 14.6%, mostly a mild hybrid EPA lists for every version of the model year, or EPA's only drive;
  doubtful 1.5%; corrected 0%).
- **"Report a decode error".** The report and the car sheet carry a screen-only form (`POST
  /api/decode-corrections`, 5 per minute per IP): which field, what the vehicle has, how the reader knows, a
  note. Stored for review only (`GET /api/admin/decode-corrections`), never shown to other readers, never
  applied; the VIN's first 11 characters only and no IP address; kept up to one year (privacy page,
  "When you report a decode error").
- **Report to NHTSA.** The audit's confirmed vPIC errors (73 VIN patterns, plus 14 patterns NHTSA tested with
  different seating layouts) are written up with the evidence for each in the research folder
  (`NHTSA-vPIC-decode-errors-2026-11-17.md` and `.csv`), not in this repository.
