# Changelog

## 1.9.1 (29 November 2026)

- **MINI names**: complaints and recalls filed under the plain model name (CLUBMAN, COUNTRYMAN) count again beside the
  series-first names (a 2013 Cooper Clubman: 3 -> 16 complaints, 13 of them under CLUBMAN, as in 1.8.0), and 5-Star
  ratings no longer rate one MINI model as another (a 2015 Cooper Convertible had the Cooper Roadster's rating) and
  rate 2017-2027 Cooper Convertibles as NHTSA's CONVERTIBLE. Details: [docs/model-names.md](docs/model-names.md), "MINI".

## 1.9.0 (29 November 2026)

- **Each source's own model name**: recalls, complaints, 5-Star ratings, fuel economy and prices are looked up under
  the names each source files the decoded vehicle under (weight series, cab, length, drive, powertrain, body, doors,
  and a reviewed list of renamed models), not under vPIC's model name alone. Before, a 2020 Silverado 1500 showed
  0 recalls, 0 complaints and no rating. Each answer says which names it used and how the match was made. Rules,
  measurements and open items: [docs/model-names.md](docs/model-names.md).
- **Electric versions**: an electric version that NHTSA files under its own name (F-150 Lightning, Blazer EV) no
  longer counts the data filed under the gasoline model's name; that data is shown as related.
- **Recall campaign text**: a campaign whose NHTSA text names only other versions of the model is listed and not
  counted; a long version (Escalade ESV, Yukon XL, Grand Cherokee L) counts a campaign filed under the plain name when
  the text names it. Whenever the text leaves doubt, the campaign counts, as before.
- **Price**: pickups, vans and chassis cabs are compared within their own weight series, and listings are decoded
  with longer VIN descriptors (`scripts/market-decode.mjs`).

## 1.8.0 (29 November 2026)

Everything since 1.7.0 (October 2026), in short:

- **VIN decoding runs on mcp.vin**: NHTSA's vPIC decoder on NHTSA's monthly database, with reviewed rule fixes; the
  live vPIC API is only a fallback. Each report carries decode checks against NHTSA test-vehicle records and EPA data.
- **Local copies of public data, refreshed on a schedule and checked before use**: NHTSA recalls, complaints, safety
  ratings, manufacturer communications, investigations and recall build dates (daily or weekly), the vPIC database
  (monthly) and, new in this release, EPA's fuel economy files (checked daily). Each file is built on the build server,
  passes a gate (integrity, schema, row floors, limited drops, known answers), is installed with a rollback copy, and
  is watched by a freshness check ([docs/nhtsa-local-data.md](docs/nhtsa-local-data.md)).
- **No requests to vehicle manufacturers**: VIN recall status became links to the manufacturer's and NHTSA's
  recall pages.
- **Research lookups from the local EPA copy**: EPA catalog menus, vehicle records and emissions answer from
  mcp.vin's copy, with `data_source` saying so; FuelEconomy.gov is asked only when the copy cannot answer.
- **Cached answers**: an answer the live API gave as a fallback, or one standing in for a failed lookup, is kept a few
  minutes, not hours; any cached answer is dropped once the data file it came from is replaced, and nothing is cached
  for 2 minutes after such a swap, while the readers may still answer from the old file.
- **New in the reports**: Price tab (asking prices from public dealer listings), Tires tab, NHTSA's own photos of the
  vehicles it crash-tested, NHTSA test-vehicle tire placards and capacities, EPA test cars, parts content (AALA),
  historical theft rates.
- **Site**: `/terms/` (draft terms of use), `GET /api/health` (version and each local data file's dates; `status: "stale"`
  with the dataset names when a refreshed file is past the freshness check's rule), redirects
  for `/docs`, `/developers`, `/integrations`, `/connect`, `/about`, `/privacy-policy` and `/terms`; the privacy page
  and the public text describe what the code does; every outside request and the terms that allow it are listed in
  [docs/data-sources.md](docs/data-sources.md).
