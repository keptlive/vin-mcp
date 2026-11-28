#!/usr/bin/env python3
"""Index FuelEconomy.gov's vehicle table for local fuel-economy matching.

Source: https://www.fueleconomy.gov/feg/download.shtml (U.S. Government work, public domain)
  - vehicles.csv.zip: one row per EPA-rated configuration, model years 1984 on (2.2 MB zipped, 22 MB of CSV);
  - emissions.csv.zip: the EPA test groups (efid) of each configuration (0.3 MB zipped).
Column names are kept exactly as in the CSV, which are also the field names of the FuelEconomy.gov
web service's vehicle record (city08, comb08, trany, VClass, ...), so the matcher reads both alike.
Empty cells become NULL (unknown), never zero. Rows without a usable id, year, make or model are
rejected and counted.

Besides the matcher's typed `vehicles` and `emissions` tables, the file keeps every CSV row as published (`records`:
all columns as text, in the CSV's column order, listed in the metadata) and every emissions row (`emission_rows`, file
order), so the research lookups (lib/epa-local.mjs) answer the web service's vehicle record, emissions list and menus
from the file.

usage: python3 scripts/import-fueleconomy.py [--refresh]
           builds data/fueleconomy.db atomically from files cached in operations/free-data/fueleconomy/
       python3 scripts/import-fueleconomy.py --vehicles ZIP --emissions ZIP --out DB [--last-modified HTTPDATE]
           (build server, scripts/nhtsa-build.sh epa) builds DB from files already downloaded"""
from pathlib import Path
from urllib.request import Request, urlopen
import argparse, csv, datetime, hashlib, io, json, os, re, sqlite3, sys, time, zipfile

ROOT = Path(__file__).resolve().parent.parent
PAGE = 'https://www.fueleconomy.gov/feg/download.shtml'
URLS = {
    'vehicles': 'https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip',
    'emissions': 'https://www.fueleconomy.gov/feg/epadata/emissions.csv.zip',
}
# Honest client name (no browser imitation): if a source refuses it, stop and report, never disguise the request.
UA = 'mcp.vin-importer/1.0 (+https://mcp.vin)'
MAX_BYTES = 20_000_000

# Columns kept (CSV names). Text columns stay text; the rest are numbers.
TEXT = ['make', 'model', 'baseModel', 'drive', 'trany', 'atvType', 'fuelType', 'fuelType1', 'fuelType2', 'eng_dscr',
        'trans_dscr', 'tCharger', 'sCharger', 'VClass', 'evMotor', 'startStop', 'mfrCode', 'guzzler', 'c240Dscr',
        'c240bDscr', 'createdOn', 'modifiedOn']
NUMBER = ['displ', 'cylinders', 'city08', 'highway08', 'comb08', 'cityA08', 'highwayA08', 'combA08', 'fuelCost08',
          'fuelCostA08', 'co2TailpipeGpm', 'co2TailpipeAGpm', 'range', 'rangeCity', 'rangeHwy', 'rangeA', 'charge120',
          'charge240', 'charge240b', 'cityE', 'highwayE', 'combE', 'phevCity', 'phevHwy', 'phevComb', 'feScore', 'ghgScore']
REQUIRED = ['id', 'year', 'make', 'model', 'trany', 'drive', 'comb08', 'displ', 'cylinders', 'atvType', 'VClass']
EMISSION_COLUMNS = ['efid', 'id', 'salesArea', 'score', 'scoreAlt', 'smartwayScore', 'standard', 'stdText']
SCHEMA = 2  # 2: records + emission_rows (2026-11-28)


def compact(text):
    """Upper-case letters and digits only; the runtime uses the same rule (lib/fueleconomy-index.mjs)."""
    return re.sub(r'[^A-Z0-9]', '', str(text or '').upper())


def csv_rows(path, member):
    with zipfile.ZipFile(path) as z:
        with z.open(member) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8', errors='replace', newline=''))


def number(value):
    text = str(value if value is not None else '').strip()
    if text == '':
        return None
    try:
        n = float(text)
    except ValueError:
        return None
    return int(n) if n.is_integer() else n


def text(value):
    t = str(value if value is not None else '').strip()
    return t or None


def build(vehicles_zip, emissions_zip, target, sources=None):
    """Builds target atomically from the two zipped CSVs; a failure keeps the old file."""
    temp = target.with_name('fueleconomy-build-' + str(os.getpid()) + '.db')
    db = sqlite3.connect(temp)
    try:
        cols = ', '.join([f'"{c}" TEXT' for c in TEXT] + [f'"{c}" REAL' for c in NUMBER])
        db.executescript(f'''CREATE TABLE vehicles(id INTEGER PRIMARY KEY, year INTEGER NOT NULL, make_key TEXT NOT NULL, {cols});
            CREATE TABLE emissions(id INTEGER NOT NULL, efid TEXT NOT NULL, salesArea TEXT, standard TEXT, stdText TEXT, PRIMARY KEY(id, efid));
            CREATE TABLE records(id INTEGER PRIMARY KEY, row TEXT NOT NULL);
            CREATE TABLE emission_rows(seq INTEGER PRIMARY KEY, id INTEGER NOT NULL, efid TEXT, salesArea TEXT, score TEXT, scoreAlt TEXT,
                                       smartwayScore TEXT, standard TEXT, stdText TEXT);
            CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT);''')
        rejected, read, kept = {}, 0, 0
        header_checked = False
        insert = f'INSERT OR REPLACE INTO vehicles VALUES({",".join("?" * (3 + len(TEXT) + len(NUMBER)))})'
        batch, records, columns = [], [], None
        for raw in csv_rows(vehicles_zip, 'vehicles.csv'):
            if not header_checked:
                missing = [c for c in REQUIRED if c not in raw]
                if missing:
                    raise ValueError('vehicles.csv lacks columns: ' + ', '.join(missing))
                columns = [c for c in raw if c is not None]
                header_checked = True
            read += 1
            vid, year = number(raw.get('id')), number(raw.get('year'))
            if not isinstance(vid, int) or not isinstance(year, int) or not (1984 <= year <= 2100) or not text(raw.get('make')) or not text(raw.get('model')):
                rejected['missing_id_year_make_or_model'] = rejected.get('missing_id_year_make_or_model', 0) + 1
                continue
            batch.append((vid, year, compact(raw['make']), *[text(raw.get(c)) for c in TEXT], *[number(raw.get(c)) for c in NUMBER]))
            records.append((vid, json.dumps([raw.get(c) if raw.get(c) is not None else '' for c in columns], ensure_ascii=False, separators=(',', ':'))))
            kept += 1
        if not read:
            raise ValueError('vehicles.csv is empty')
        db.executemany(insert, batch)
        db.executemany('INSERT OR REPLACE INTO records VALUES(?,?)', records)
        efids, e_read = 0, 0
        known = {r[0] for r in batch}
        e_batch, e_rows = [], []
        for raw in csv_rows(emissions_zip, 'emissions.csv'):
            e_read += 1
            if e_read == 1:
                missing = [c for c in ('efid', 'id') if c not in raw]  # the other columns are kept when present, else empty
                if missing:
                    raise ValueError('emissions.csv lacks columns: ' + ', '.join(missing))
            vid, efid = number(raw.get('id')), text(raw.get('efid'))
            if not isinstance(vid, int) or not efid or vid not in known:
                rejected['emissions_row_without_vehicle'] = rejected.get('emissions_row_without_vehicle', 0) + 1
                continue
            e_batch.append((vid, efid.upper(), text(raw.get('salesArea')), text(raw.get('standard')), text(raw.get('stdText'))))
            e_rows.append((vid, *[raw.get(c) or '' for c in EMISSION_COLUMNS if c != 'id']))
        db.executemany('INSERT OR IGNORE INTO emissions VALUES(?,?,?,?,?)', e_batch)
        db.executemany('INSERT INTO emission_rows(id, efid, salesArea, score, scoreAlt, smartwayScore, standard, stdText) VALUES(?,?,?,?,?,?,?,?)', e_rows)
        efids = db.execute('SELECT count(*) FROM emissions').fetchone()[0]
        db.executescript('CREATE INDEX by_year_make ON vehicles(year, make_key); CREATE INDEX emission_rows_by_id ON emission_rows(id, seq);')
        years = db.execute('SELECT min(year), max(year) FROM vehicles').fetchone()
        built = datetime.datetime.now(datetime.timezone.utc).isoformat()
        vehicles_source = next((s for s in sources or [] if s.get('file') == 'vehicles.csv.zip'), {})
        metadata = {'dataset': 'fueleconomy', 'schema': SCHEMA, 'page': PAGE, 'sources': sources or [], 'model_years': list(years),
                    'vehicle_rows_read': read, 'configurations': kept, 'emissions_rows_read': e_read, 'test_group_links': efids,
                    'emission_rows': len(e_rows), 'rejected': rejected, 'columns': columns, 'emission_columns': EMISSION_COLUMNS,
                    # the file's date: EPA's Last-Modified of vehicles.csv.zip (lib/epa-local.mjs, scripts/nhtsa_datasets.py)
                    'source_last_modified': vehicles_source.get('last_modified'),
                    'indexed_at': built, 'built_at': built}
        db.execute('INSERT INTO metadata VALUES(?,?)', ('source', json.dumps(metadata)))
        db.commit()
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('Integrity failure')
        db.execute('VACUUM')
        db.close()
        os.replace(temp, target)
        return metadata
    except BaseException:
        db.close()
        temp.unlink(missing_ok=True)
        raise


def source_entry(path, url, last_modified=None):
    payload = Path(path).read_bytes()
    return {'file': Path(url).name, 'url': url, 'bytes': len(payload), 'sha256': hashlib.sha256(payload).hexdigest(),
            'last_modified': last_modified}


def main(argv=None):
    ap = argparse.ArgumentParser(description='Index FuelEconomy.gov vehicles.csv + emissions.csv into a SQLite file.')
    ap.add_argument('--refresh', action='store_true', help='download again into operations/free-data/fueleconomy/')
    ap.add_argument('--vehicles', help='vehicles.csv.zip already downloaded (build server)')
    ap.add_argument('--emissions', help='emissions.csv.zip already downloaded (build server)')
    ap.add_argument('--out', help='target file (default data/fueleconomy.db)')
    ap.add_argument('--last-modified', help="EPA's Last-Modified of vehicles.csv.zip (the file's date)")
    ap.add_argument('--emissions-last-modified', help="EPA's Last-Modified of emissions.csv.zip")
    a = ap.parse_args(argv)
    target = Path(a.out) if a.out else ROOT / 'data/fueleconomy.db'
    target.parent.mkdir(parents=True, exist_ok=True)
    if a.vehicles or a.emissions:
        if not (a.vehicles and a.emissions):
            ap.error('--vehicles and --emissions go together')
        sources = [source_entry(a.vehicles, URLS['vehicles'], a.last_modified),
                   source_entry(a.emissions, URLS['emissions'], a.emissions_last_modified)]
        print(json.dumps(build(Path(a.vehicles), Path(a.emissions), target, sources), indent=2))
        return 0
    cache = ROOT / 'operations/free-data/fueleconomy'
    cache.mkdir(parents=True, exist_ok=True)
    sources, paths = [], {}
    for name, url in URLS.items():
        path = cache / url.rsplit('/', 1)[-1]
        last_modified = None
        if not path.exists() or a.refresh:
            time.sleep(3)  # gentle on fueleconomy.gov
            with urlopen(Request(url, headers={'User-Agent': UA}), timeout=120) as r:
                payload = r.read(MAX_BYTES + 1)
                last_modified = r.headers.get('Last-Modified')
            if len(payload) > MAX_BYTES:
                raise ValueError('Download size limit: ' + url)
            staged = path.with_suffix(path.suffix + '.download')
            staged.write_bytes(payload)
            os.replace(staged, path)
            if last_modified:
                (cache / (path.name + '.last-modified')).write_text(last_modified)
        lm_file = cache / (path.name + '.last-modified')
        sources.append(source_entry(path, url, lm_file.read_text().strip() if lm_file.exists() else None))
        paths[name] = path
    print(json.dumps(build(paths['vehicles'], paths['emissions'], target, sources), indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
