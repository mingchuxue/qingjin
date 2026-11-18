"""Self-hosted opt-in aggregate usage service. No IP/access/body logging.
Run one worker behind operator-owned HTTPS; see README. No third-party calls.
"""
import argparse
import collections
from contextlib import contextmanager
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
import uuid

ZONE = dt.timezone(dt.timedelta(hours=8))


def valid_id(value):
    try:
        parsed = uuid.UUID(value)
        return isinstance(value, str) and str(parsed) == value and parsed.version == 4
    except (ValueError, TypeError, AttributeError):
        return False


def json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate field')
        result[key] = value
    return result


class Store:
    def __init__(self, database, hash_secret, clock=time.time, new_id_limit=1000):
        if len(hash_secret.encode()) < 32:
            raise ValueError('hash secret must have at least 32 bytes')
        self.database, self.secret, self.clock = str(database), hash_secret.encode(), clock
        self.new_id_limit = new_id_limit
        self.lock = threading.Lock()
        with self.connect() as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY, first_day TEXT NOT NULL, last_day TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS days(day TEXT NOT NULL, id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, PRIMARY KEY(day,id));
            CREATE TABLE IF NOT EXISTS windows(day TEXT NOT NULL, slot INTEGER NOT NULL, id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, PRIMARY KEY(day,slot,id));
            CREATE TABLE IF NOT EXISTS intake(day TEXT PRIMARY KEY, amount INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS tombstones(id TEXT PRIMARY KEY, expires_day TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS erase_intake(day TEXT PRIMARY KEY, amount INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS days_by_id ON days(id);
            CREATE INDEX IF NOT EXISTS windows_by_id ON windows(id);
            CREATE INDEX IF NOT EXISTS tombstones_by_expiry ON tombstones(expires_day);
            ''')
            fingerprint = hashlib.sha256(self.secret).hexdigest()
            old = db.execute("SELECT value FROM metadata WHERE key='secret_fingerprint'").fetchone()
            if old and not hmac.compare_digest(old[0], fingerprint):
                raise ValueError('hash secret does not match existing database; migration required')
            db.execute("INSERT OR IGNORE INTO metadata VALUES('secret_fingerprint',?)", (fingerprint,))
            if db.execute("SELECT value FROM metadata WHERE key='secret_fingerprint'").fetchone()[0] != fingerprint:
                raise ValueError('database initialized with different hash secret')

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.database, timeout=3)
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA secure_delete=ON')
        db.execute('PRAGMA journal_mode=WAL')
        try:
            with db:
                yield db
        finally:
            db.close()

    def digest(self, client_id):
        if not valid_id(client_id):
            raise ValueError('invalid ID')
        return hmac.new(self.secret, client_id.encode(), hashlib.sha256).hexdigest()

    def date_slot(self):
        moment = dt.datetime.fromtimestamp(self.clock(), ZONE)
        return moment.date().isoformat(), moment.hour * 2 + moment.minute // 30

    def prune(self, db):
        day, _ = self.date_slot()
        cutoff = (dt.date.fromisoformat(day) - dt.timedelta(days=89)).isoformat()
        db.execute('DELETE FROM tombstones WHERE expires_day <= ?', (day,))
        for table in ['days', 'windows', 'intake', 'erase_intake']:
            db.execute(f'DELETE FROM {table} WHERE day < ?', (cutoff,))

    def maintain(self):
        with self.lock, self.connect() as db:
            self.prune(db)
            db.commit()
            db.execute('PRAGMA wal_checkpoint(TRUNCATE)')

    def visit(self, client_id):
        digest = self.digest(client_id)
        day, slot = self.date_slot()
        with self.lock, self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            self.prune(db)
            if db.execute('SELECT 1 FROM tombstones WHERE id=?', (digest,)).fetchone():
                raise PermissionError('withdrawn identifier')
            exists = db.execute('SELECT 1 FROM clients WHERE id=?', (digest,)).fetchone()
            if not exists:
                amount = db.execute('SELECT amount FROM intake WHERE day=?', (day,)).fetchone()
                if amount and amount[0] >= self.new_id_limit:
                    raise OverflowError('new identifier budget exceeded')
                db.execute('INSERT INTO clients VALUES(?,?,?)', (digest, day, day))
                db.execute('INSERT INTO intake VALUES(?,1) ON CONFLICT(day) DO UPDATE SET amount=amount+1', (day,))
            db.execute('UPDATE clients SET last_day=? WHERE id=?', (day, digest))
            db.execute('INSERT OR IGNORE INTO days VALUES(?,?)', (day, digest))
            db.execute('INSERT OR IGNORE INTO windows VALUES(?,?,?)', (day, slot, digest))
        # No aggregate counts or identifiers returned to public clients.
        return {'accepted': True, 'window': f'{day}/{slot}', 'timezone': 'Asia/Shanghai'}

    def forget(self, client_id):
        digest = self.digest(client_id)
        day, _ = self.date_slot()
        expires = (dt.date.fromisoformat(day) + dt.timedelta(days=7)).isoformat()
        with self.lock, self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            self.prune(db)
            known = db.execute('SELECT 1 FROM clients WHERE id=?', (digest,)).fetchone()
            marked = db.execute('SELECT 1 FROM tombstones WHERE id=?', (digest,)).fetchone()
            if not known and not marked:
                amount = db.execute('SELECT amount FROM erase_intake WHERE day=?', (day,)).fetchone()
                if amount and amount[0] >= self.new_id_limit:
                    raise OverflowError('erasure intake budget exceeded')
                db.execute('INSERT INTO erase_intake VALUES(?,1) ON CONFLICT(day) DO UPDATE SET amount=amount+1', (day,))
            db.execute('DELETE FROM clients WHERE id=?', (digest,))
            db.execute('INSERT OR IGNORE INTO tombstones VALUES(?,?)', (digest, expires))
        return {'deleted': True}  # Same response for known/unknown IDs.

    def summary(self):
        with self.lock, self.connect() as db:
            self.prune(db)
            total = db.execute('SELECT COUNT(*) FROM clients').fetchone()[0]
            daily = db.execute('''SELECT days.day, COUNT(*),
              (SELECT COUNT(*) FROM windows WHERE windows.day=days.day)
              FROM days GROUP BY days.day ORDER BY days.day DESC''').fetchall()
        return {'timezone': 'Asia/Shanghai', 'retentionDays': 90,
                'retainedConsentingIds': total,
                'definition': '随机标识不等于人数；累计为已参与且尚未删除的标识，日活按上海日，使用时段每ID每半小时最多一次；仅同意参与者，非全部用户。',
                'daily': [{'date': row[0], 'activeIds': row[1], 'usageWindows': row[2]} for row in daily]}


class RateGate:
    def __init__(self, maximum=120, clock=time.monotonic):
        self.maximum, self.clock, self.times, self.lock = maximum, clock, collections.deque(), threading.Lock()

    def allow(self):
        with self.lock:
            now = self.clock()
            while self.times and self.times[0] <= now - 60:
                self.times.popleft()
            if len(self.times) >= self.maximum:
                return False
            self.times.append(now)
            return True


def make_server(address, store, admin_token, origins, max_requests=120):
    if hmac.compare_digest(admin_token.encode(), store.secret):
        raise ValueError('admin token and hash secret must be different')
    if len(admin_token.encode()) < 32:
        raise ValueError('admin token must have at least 32 bytes')
    if not origins or any(origin == 'null' or '*' in origin or urlsplit(origin).path or urlsplit(origin).query or urlsplit(origin).fragment
                          or urlsplit(origin).username or urlsplit(origin).password
                          or urlsplit(origin).scheme not in ['http', 'https'] or not urlsplit(origin).hostname for origin in origins):
        raise ValueError('exact Origin allowlist required, no paths/null/wildcards')
    gate = RateGate(max_requests)

    class Handler(BaseHTTPRequestHandler):
        server_version = 'QingjinUsage'
        sys_version = ''

        def setup(self):
            super().setup()
            self.connection.settimeout(5)

        def log_message(self, *args):
            pass  # No address, URL, ID, header or body logging.

        def reply(self, status, payload, cors=False):
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            if cors:
                self.send_header('Access-Control-Allow-Origin', self.headers['Origin'])
                self.send_header('Vary', 'Origin')
                self.send_header('Access-Control-Allow-Methods', 'POST')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            if status == 429:
                self.send_header('Retry-After', '60')
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            allowed = (self.path in ['/v1/visit', '/v1/forget'] and self.headers.get('Origin') in origins
                       and self.headers.get('Access-Control-Request-Method') == 'POST'
                       and self.headers.get('Access-Control-Request-Headers', '').lower().strip() in ['', 'content-type'])
            self.reply(200 if allowed else 403, {'allowed': allowed}, allowed)

        def do_GET(self):
            if self.path != '/v1/admin/summary':
                return self.reply(404, {'error': 'not_found'})
            # CLI/private operator endpoint only: never CORS-enable admin data.
            supplied = self.headers.get('Authorization', '')
            if self.headers.get('Origin') or not hmac.compare_digest(supplied.encode(), ('Bearer ' + admin_token).encode()):
                return self.reply(401, {'error': 'unauthorized'})
            try:
                return self.reply(200, store.summary())
            except sqlite3.Error:
                return self.reply(503, {'error': 'storage_unavailable'})

        def do_POST(self):
            if self.path not in ['/v1/visit', '/v1/forget']:
                return self.reply(404, {'error': 'not_found'})
            if self.headers.get('Origin') not in origins:
                return self.reply(403, {'error': 'origin_denied'})
            if not gate.allow():
                return self.reply(429, {'error': 'rate_limited'}, True)
            if self.path == '/v1/visit' and (self.headers.get('DNT') == '1' or self.headers.get('Sec-GPC') == '1'):
                return self.reply(403, {'error': 'privacy_signal'}, True)
            try:
                length = int(self.headers.get('Content-Length', '-1'))
            except ValueError:
                length = -1
            if self.headers.get('Transfer-Encoding') or length < 0:
                return self.reply(400, {'error': 'invalid_length'}, True)
            if length > 512:
                return self.reply(413, {'error': 'body_too_large'}, True)
            if self.headers.get('Content-Type', '').split(';')[0].strip() != 'application/json':
                return self.reply(415, {'error': 'json_required'}, True)
            try:
                value = json.loads(self.rfile.read(length), object_pairs_hook=json_object)
                if not isinstance(value, dict) or set(value) != {'clientId'} or not valid_id(value['clientId']):
                    raise ValueError('invalid payload')
                result = store.visit(value['clientId']) if self.path.endswith('/visit') else store.forget(value['clientId'])
                self.reply(200, result, True)
            except (ValueError, UnicodeError):
                self.reply(400, {'error': 'invalid_payload'}, True)
            except PermissionError:
                self.reply(403, {'error': 'consent_revoked'}, True)
            except OverflowError:
                self.reply(429, {'error': 'new_identifier_budget'}, True)
            except sqlite3.Error:
                self.reply(503, {'error': 'storage_unavailable'}, True)
            except (OSError, TimeoutError):
                pass  # Disconnected clients cannot trigger access/error traces.

    class QuietServer(ThreadingHTTPServer):
        daemon_threads = True
        last_maintenance = 0
        def service_actions(self):
            if time.monotonic() - self.last_maintenance >= 300:
                try:
                    store.maintain()
                except sqlite3.Error:
                    pass
                self.last_maintenance = time.monotonic()
        def handle_error(self, request, address):
            pass  # Do not let default traceback persist addresses or request details.

    return QuietServer(address, Handler)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--db', required=True, help='persistent DB outside repository/web root')
    parser.add_argument('--port', type=int, default=8920)
    args = parser.parse_args()
    db_path = Path(args.db).resolve()
    root = Path(__file__).resolve().parent.parent
    if db_path == root or root in db_path.parents:
        raise SystemExit('数据库必须放在源码/静态站点目录以外')
    db_path.parent.mkdir(parents=True, exist_ok=True)
    os.umask(0o077)
    origins = set(filter(None, os.environ.get('QJ_USAGE_ORIGINS', '').split(',')))
    store = Store(db_path, os.environ.get('QJ_USAGE_HASH_SECRET', ''))
    service = make_server(('127.0.0.1', args.port), store, os.environ.get('QJ_USAGE_ADMIN_TOKEN', ''), origins)
    print('Qingjin usage backend listening on loopback only; no production deployment implied.', flush=True)
    service.serve_forever()


if __name__ == '__main__':
    main()
