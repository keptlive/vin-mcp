"""scripts/nhtsa-build.sh epa against a local stand-in for fueleconomy.gov: opaque (non-MD5) ETags like its IIS server,
a download only when a file changed, the importer run on what was downloaded, and the gate's verdict recorded."""
import csv, http.server, importlib.util, io, json, os, pathlib, subprocess, sys, tempfile, threading, unittest, zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import nhtsa_datasets as nd  # noqa: E402
spec = importlib.util.spec_from_file_location('importer', ROOT / 'scripts/import-fueleconomy.py')
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


def zipped(member, rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(rows[0]))
    w.writeheader()
    for r in rows:
        w.writerow(r)
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        z.writestr(member, buf.getvalue())
    return out.getvalue()


BASE = dict.fromkeys(['id', 'year'] + importer.TEXT + importer.NUMBER, '')
VEHICLES = zipped('vehicles.csv', [dict(BASE, id='39691', year='2018', make='Nissan', model='Rogue AWD', trany='Automatic (variable gear ratios)', comb08='27')])
EMISSIONS = zipped('emissions.csv', [{'efid': 'JNSXV02.5G2A', 'id': '39691', 'salesArea': '7', 'score': '5', 'scoreAlt': '-1',
                                      'smartwayScore': '-1', 'standard': 'T3B70', 'stdText': 'Tier 3 Bin 70'}])
LM = 'Fri, 20 Nov 2026 14:30:38 GMT'


class EpaServer(http.server.BaseHTTPRequestHandler):
    files = {'/feg/epadata/vehicles.csv.zip': VEHICLES, '/feg/epadata/emissions.csv.zip': EMISSIONS}
    etag = '"91f242b6fb78dd1:0"'  # the form fueleconomy.gov sends: not an MD5
    log = []

    def answer(self, body):
        path = self.path
        self.log.append((self.command, path, self.headers.get('If-Modified-Since')))
        if path not in self.files:
            self.send_response(404); self.end_headers(); return
        if self.command == 'GET' and self.headers.get('If-Modified-Since') == LM:
            self.send_response(304); self.end_headers(); return
        self.send_response(200)
        self.send_header('ETag', self.etag)
        self.send_header('Last-Modified', LM)
        self.send_header('Content-Length', str(len(self.files[path])))
        self.end_headers()
        if body:
            self.wfile.write(self.files[path])

    def do_HEAD(self):
        self.answer(False)

    def do_GET(self):
        self.answer(True)

    def log_message(self, *args):
        pass


class EpaBuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.work = pathlib.Path(self.tmp.name)
        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), EpaServer)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        EpaServer.log = []
        self.env = dict(os.environ, NHTSA_WORK=str(self.work), NHTSA_MIN_FREE_GB='0', NHTSA_LOCK_WAIT='5',
                        NHTSA_EPA_URL=f'http://127.0.0.1:{self.server.server_address[1]}/feg/epadata')

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def run_build(self):
        return subprocess.run(['bash', str(ROOT / 'scripts/nhtsa-build.sh'), 'epa'], env=self.env, capture_output=True, text=True, timeout=300)

    def status(self):
        return json.loads((self.work / 'publish/builder-status.json').read_text())['datasets']['fueleconomy']

    def test_download_build_and_gate(self):
        r = self.run_build()
        dl = self.work / 'dl'
        # both files downloaded once, kept with their ETag and Last-Modified (no MD5 check: the ETag is not one)
        self.assertEqual(sorted(p for m, p, _ in EpaServer.log if m == 'GET'), ['/feg/epadata/emissions.csv.zip', '/feg/epadata/vehicles.csv.zip'], r.stderr)
        self.assertEqual((dl / 'vehicles.csv.zip').read_bytes(), VEHICLES)
        self.assertEqual((dl / 'vehicles.csv.zip.etag').read_text().strip(), '91f242b6fb78dd1:0')
        self.assertEqual((dl / 'vehicles.csv.zip.last-modified').read_text().strip(), LM)
        # the importer built a schema 2 file dated by EPA's Last-Modified ...
        built = json.loads((self.work / 'logs/fueleconomy-build.json').read_text())
        self.assertEqual((built['schema'], built['source_last_modified'], built['configurations']), (2, LM, 1))
        # ... which the gate refuses (one configuration, floor 48,000): nothing published, the verdict recorded, exit 1
        self.assertEqual(r.returncode, 1, r.stderr)
        self.assertEqual(self.status()['result'], 'gate_failed')
        self.assertFalse((self.work / 'publish/fueleconomy.json').exists())
        # the next run: the HEAD shows the same ETag, so nothing is downloaded again
        EpaServer.log = []
        self.run_build()
        self.assertEqual([m for m, _, _ in EpaServer.log], ['HEAD', 'HEAD'])
        # a new ETag with the same Last-Modified: a GET conditional on the stored date, answered 304, still nothing new
        EpaServer.etag = '"8a1f00c2fb78dd1:0"'
        EpaServer.log = []
        self.run_build()
        self.assertEqual(sorted((m, ims) for m, _, ims in EpaServer.log), [('GET', LM), ('GET', LM), ('HEAD', None), ('HEAD', None)])
        self.assertEqual((dl / 'vehicles.csv.zip.etag').read_text().strip(), '91f242b6fb78dd1:0')


VPATH, EPATH = '/feg/epadata/vehicles.csv.zip', '/feg/epadata/emissions.csv.zip'
VEHICLES2 = zipped('vehicles.csv', [dict(BASE, id='39691', year='2018', make='Nissan', model='Rogue AWD', trany='Automatic (variable gear ratios)', comb08='27'),
                                    dict(BASE, id='39690', year='2018', make='Nissan', model='Rogue FWD', trany='Automatic (variable gear ratios)', comb08='29')])
LM2 = 'Fri, 04 Dec 2026 14:30:38 GMT'


class EpaSite(http.server.BaseHTTPRequestHandler):
    """fueleconomy.gov with its own ETag, Last-Modified and (when set) error status per file."""
    files, status, log = {}, {}, []

    def answer(self, body):
        self.log.append((self.command, self.path))
        if self.path not in self.files:
            self.send_response(404); self.end_headers(); return
        if self.status.get(self.path):
            self.send_response(self.status[self.path]); self.end_headers(); return
        data, etag, lm = self.files[self.path]
        if self.command == 'GET' and self.headers.get('If-Modified-Since') == lm:
            self.send_response(304); self.end_headers(); return
        self.send_response(200)
        self.send_header('ETag', etag)
        self.send_header('Last-Modified', lm)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if body:
            self.wfile.write(data)

    def do_HEAD(self):
        self.answer(False)

    def do_GET(self):
        self.answer(True)

    def log_message(self, *args):
        pass


class EpaRetryTest(EpaBuildTest):
    """2026-11-28 review: a run that downloaded EPA's new vehicles.csv but failed on emissions.csv made the next run
    say "unchanged" and confirm the old copy, so the new file was never built. The rebuild now follows the files on hand."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.work = pathlib.Path(self.tmp.name)
        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), EpaSite)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        EpaSite.files = {VPATH: (VEHICLES, '"91f242b6fb78dd1:0"', LM), EPATH: (EMISSIONS, '"59a7fab6fb78dd1:0"', LM)}
        EpaSite.status, EpaSite.log = {}, []
        self.env = dict(os.environ, NHTSA_WORK=str(self.work), NHTSA_MIN_FREE_GB='0', NHTSA_LOCK_WAIT='5',
                        NHTSA_EPA_URL=f'http://127.0.0.1:{self.server.server_address[1]}/feg/epadata')

    test_download_build_and_gate = None  # EpaBuildTest's own test, with its own stand-in

    def test_a_half_failed_run_is_retried_not_counted_unchanged(self):
        dl, pub = self.work / 'dl', self.work / 'publish'
        self.run_build()  # both files downloaded; the toy build fails the gate (floor 48,000): nothing published
        self.assertEqual(self.status()['result'], 'gate_failed')
        # as if those very files had been built and published (the real gate needs EPA's 50,000 rows)
        nd.write_json(pub / 'fueleconomy.json', {'dataset': 'fueleconomy', 'file': 'fueleconomy.000000000000.db', 'sha256': '0' * 64,
                                                 'source_files': nd.source_info('fueleconomy', dl)})
        nd.note(pub, 'fueleconomy', 'published', confirmed=True, source_modified=LM, published_sha256='0' * 64)
        self.assertTrue(all(s['md5'] for s in nd.source_info('fueleconomy', dl)))
        # the files on hand are the published copy's: unchanged, confirmed
        r = self.run_build()
        st = self.status()
        self.assertEqual((r.returncode, st['result']), (0, 'unchanged'), r.stderr)
        confirmed, source = st['confirmed_at'], st['source_modified']
        self.assertEqual(source, '2026-11-20T14:30:38Z')
        # EPA changes vehicles.csv and emissions.csv is refused (a 503 takes curl's retries, minutes; it fails the same way)
        EpaSite.files[VPATH] = (VEHICLES2, '"a1b2c3d4fb78dd1:0"', LM2)
        EpaSite.status = {EPATH: 403}
        r = self.run_build()
        st = self.status()
        self.assertEqual((r.returncode, st['result']), (1, 'failed'), r.stderr)
        self.assertEqual((dl / 'vehicles.csv.zip').read_bytes(), VEHICLES2)  # the new file is on hand ...
        self.assertEqual((st['confirmed_at'], st['source_modified']), (confirmed, source))  # ... but nothing claims it was built
        # the next run: both files answer "same" to their HEAD; the new vehicles.csv is built, not called unchanged
        EpaSite.status, EpaSite.log = {}, []
        r = self.run_build()
        self.assertEqual(sorted(m for m, _ in EpaSite.log), ['HEAD', 'HEAD'])
        built = json.loads((self.work / 'logs/fueleconomy-build.json').read_text())
        self.assertEqual((built['configurations'], built['source_last_modified']), (2, LM2))
        st = self.status()
        self.assertEqual((r.returncode, st['result']), (1, 'gate_failed'), r.stderr)  # the toy file fails the gate again ...
        self.assertEqual((st['confirmed_at'], st['source_modified']), (confirmed, source))  # ... and is not confirmed
        self.assertEqual(st['published_sha256'], '0' * 64)
        # and the run after that tries again (a failed gate is not "unchanged")
        r = self.run_build()
        self.assertEqual(self.status()['result'], 'gate_failed', r.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=1)
