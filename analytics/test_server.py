import contextlib
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import http.client
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
import uuid

from server import Store, RateGate, make_server

SECRET = 'local-mock-hash-secret-' + 'x' * 32
ADMIN = 'local-mock-admin-token-' + 'y' * 32
ORIGIN = 'https://school.example'


class UsageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'counts.sqlite'
        self.clock = [dt.datetime.fromisoformat('2026-11-18T23:59:00+08:00').timestamp()]
        self.store = Store(self.path, SECRET, lambda: self.clock[0])
        self.client = str(uuid.uuid4())

    def tearDown(self):
        self.temp.cleanup()

    def test_refresh_tabs_restart_and_concurrent_dedup(self):
        another = Store(self.path, SECRET, lambda: self.clock[0])
        with ThreadPoolExecutor(max_workers=12) as pool:
            list(pool.map(lambda n: (self.store if n % 2 else another).visit(self.client), range(40)))
        report = another.summary()
        self.assertEqual(report['retainedConsentingIds'], 1)
        self.assertEqual(report['daily'], [{'date': '2026-11-18', 'activeIds': 1, 'usageWindows': 1}])
        self.assertNotIn(self.client, self.path.read_bytes().decode(errors='ignore'))

    def test_server_midnight_halfhour_and_multiple_ids(self):
        self.store.visit(self.client)
        self.clock[0] += 120
        self.store.visit(self.client)
        self.clock[0] += 1800
        self.store.visit(self.client)
        self.store.visit(str(uuid.uuid4()))
        result = self.store.summary()
        self.assertEqual(result['retainedConsentingIds'], 2)
        self.assertEqual(result['daily'][0], {'date': '2026-11-19', 'activeIds': 2, 'usageWindows': 3})
        self.assertEqual(result['daily'][1]['activeIds'], 1)

    def test_erase_idempotent_prevents_late_resurrection(self):
        self.store.visit(self.client)
        self.store.forget(self.client)
        self.store.forget(self.client)
        self.assertEqual(self.store.summary()['retainedConsentingIds'], 0)
        self.assertEqual(self.store.summary()['daily'], [])
        with self.assertRaises(PermissionError): self.store.visit(self.client)
        pending = str(uuid.uuid4())
        self.store.forget(pending)  # Forget may reach the service before aborted visit.
        with self.assertRaises(PermissionError): self.store.visit(pending)

    def test_retention_and_secret_mismatch(self):
        self.store.visit(self.client)
        self.store.forget(str(uuid.uuid4()))
        self.clock[0] += 91 * 86400
        report = self.store.summary()
        self.assertEqual(report['daily'], [])
        self.assertEqual(report['retainedConsentingIds'], 1)
        with self.store.connect() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM tombstones').fetchone()[0], 0)
        with self.assertRaises(ValueError): Store(self.path, SECRET + 'changed')

    def test_forgery_budget_cannot_be_reset_by_forget(self):
        limited = Store(self.path, SECRET, lambda: self.clock[0], new_id_limit=1)
        limited.visit(self.client)
        limited.forget(self.client)
        with self.assertRaises(OverflowError): limited.visit(str(uuid.uuid4()))
        limited.forget(str(uuid.uuid4()))
        with self.assertRaises(OverflowError): limited.forget(str(uuid.uuid4()))

    def test_database_failure_and_recovery(self):
        old = self.store.database
        self.store.database = str(Path(self.temp.name) / 'not-created' / 'bad.sqlite')
        import sqlite3
        with self.assertRaises(sqlite3.Error): self.store.visit(self.client)
        self.store.database = old
        self.store.visit(self.client)
        self.assertEqual(self.store.summary()['retainedConsentingIds'], 1)

    def test_global_rate_and_validation(self):
        clock = [0]
        gate = RateGate(2, lambda: clock[0])
        self.assertTrue(gate.allow()); self.assertTrue(gate.allow()); self.assertFalse(gate.allow())
        clock[0] = 61
        self.assertTrue(gate.allow())
        for value in ['123', str(uuid.uuid1()), None, 12]:
            with self.assertRaises(ValueError): self.store.visit(value)
        with self.assertRaises(ValueError): make_server(('127.0.0.1', 0), self.store, 'short', {ORIGIN})
        with self.assertRaises(ValueError): make_server(('127.0.0.1', 0), self.store, ADMIN, {'null'})

    def test_real_http_security_validation_cors_and_aggregate(self):
        service = make_server(('127.0.0.1', 0), self.store, ADMIN, {ORIGIN})
        worker = threading.Thread(target=service.serve_forever, daemon=True)
        worker.start()
        def request(method, path, value=None, extra=None):
            connection = http.client.HTTPConnection('127.0.0.1', service.server_port, timeout=3)
            body = json.dumps(value).encode() if isinstance(value, (dict, list)) else value
            headers = {'Origin': ORIGIN, 'Content-Type': 'application/json'}
            if extra: headers.update(extra)
            if headers.get('Origin') is None: del headers['Origin']
            connection.request(method, path, body, headers)
            response = connection.getresponse()
            result = response.status, dict(response.getheaders()), json.loads(response.read())
            connection.close()
            return result
        capture = io.StringIO()
        try:
            with contextlib.redirect_stderr(capture):
                status, headers, payload = request('POST', '/v1/visit', {'clientId': self.client})
                self.assertEqual(status, 200); self.assertNotIn('retainedConsentingIds', payload)
                self.assertEqual(headers['Cache-Control'], 'no-store')
                self.assertEqual(headers['Access-Control-Allow-Origin'], ORIGIN)
                for extra in [{'Origin': 'null'}, {'Origin': 'https://evil.example'}, {'DNT': '1'}, {'Sec-GPC': '1'}]:
                    self.assertEqual(request('POST', '/v1/visit', {'clientId': self.client}, extra)[0], 403)
                for value in [{'clientId': self.client, 'url': 'secret'}, {'clientId': 'invalid'}, [], b'{"clientId":"a","clientId":"b"}']:
                    self.assertEqual(request('POST', '/v1/visit', value)[0], 400)
                self.assertEqual(request('POST', '/v1/visit', b'x' * 513)[0], 413)
                self.assertEqual(request('POST', '/v1/visit', b'{}', {'Content-Type': 'text/plain'})[0], 415)
                self.assertEqual(request('POST', '/v1/visit?key=forbidden', {})[0], 404)
                self.assertEqual(request('OPTIONS', '/v1/visit', extra={'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type'})[0], 200)
                self.assertEqual(request('OPTIONS', '/v1/visit', extra={'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization'})[0], 403)
                for extra in [{'Origin': None}, {'Origin': None, 'Authorization': 'Bearer wrong'}, {'Authorization': 'Bearer '+ADMIN}]:
                    self.assertEqual(request('GET', '/v1/admin/summary', extra=extra)[0], 401)
                status, headers, summary = request('GET', '/v1/admin/summary', extra={'Origin': None, 'Authorization': 'Bearer '+ADMIN})
                self.assertEqual(status, 200); self.assertNotIn('Access-Control-Allow-Origin', headers)
                self.assertEqual(summary['retainedConsentingIds'], 1)
                self.assertNotIn(self.client, json.dumps(summary))
                self.assertEqual(request('POST', '/v1/forget', {'clientId': self.client}, {'DNT': '1'})[0], 200)
                self.assertEqual(request('POST', '/v1/visit', {'clientId': self.client})[0], 403)
            self.assertEqual(capture.getvalue(), '')
        finally:
            service.shutdown(); service.server_close(); worker.join()


    def test_jsdom_client_real_local_http_consent_dedup_and_withdraw(self):
        import subprocess
        service = make_server(('127.0.0.1', 0), self.store, ADMIN, {ORIGIN})
        worker = threading.Thread(target=service.serve_forever, daemon=True)
        worker.start()
        code = r"""
const assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),factory=require('./assets/usage.js');
let chain=Promise.resolve();const map=new Map(),storage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
const locks={request:(_n,fn)=>{const p=chain.then(fn);chain=p.catch(()=>{});return p;}};
const windows=[];
function client(){const dom=new JSDOM('<section></section>',{url:'https://school.example',runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window;windows.push(w);w.Date.now=()=>CLOCKVALUE;w.AbortController=AbortController;Object.defineProperty(w.navigator,'locks',{value:locks});Object.defineProperty(w,'localStorage',{value:storage});w.QINGJIN_USAGE_CONFIG={endpoint:'http://127.0.0.1:PORTVALUE',operator:'本地测试',privacyVersion:'1'};w.fetch=(url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:'https://school.example'}});const c=factory(w);c.start();return c;}
async function summary(){const r=await fetch('http://127.0.0.1:PORTVALUE/v1/admin/summary',{headers:{Authorization:'Bearer ADMINVALUE'}});return r.json();}
(async()=>{const first=client();await first.consent(true);const second=client();await second.consent(true);let totals=await summary();assert.equal(totals.retainedConsentingIds,1);assert.equal(totals.daily[0].activeIds,1);assert.equal(totals.daily[0].usageWindows,1);await first.withdraw();await second.send();totals=await summary();assert.equal(totals.retainedConsentingIds,0);assert.equal(totals.daily.length,0);for(const w of windows)w.close();})().catch(e=>{console.error(e.message);process.exit(1);});
""".replace('PORTVALUE', str(service.server_port)).replace('ADMINVALUE', ADMIN).replace('CLOCKVALUE', str(int(self.clock[0] * 1000)))
        try:
            result = subprocess.run(['node', '-e', code], cwd=Path(__file__).resolve().parent.parent,
                                    capture_output=True, text=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(self.store.summary()['retainedConsentingIds'], 0)
        finally:
            service.shutdown(); service.server_close(); worker.join()


    def test_admin_cli_filters_untrusted_text_and_refuses_redirects(self):
        from admin import clean_summary, NoRedirect
        value = {'timezone': 'Asia/Shanghai', 'retentionDays': 90, 'retainedConsentingIds': 2,
                 'daily': [{'date': '2026-11-18', 'activeIds': 1, 'usageWindows': 2}],
                 'definition': 'untrusted-echo', 'clientId': self.client, 'token': 'mock-sensitive-output'}
        result = json.dumps(clean_summary(value))
        self.assertNotIn(self.client, result)
        self.assertNotIn('untrusted-echo', result)
        self.assertNotIn('mock-sensitive-output', result)
        with self.assertRaises(ValueError): clean_summary({**value, 'retainedConsentingIds': True})
        with self.assertRaises(ValueError): NoRedirect().redirect_request(None, None, None)


if __name__ == '__main__': unittest.main()
