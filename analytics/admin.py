"""Private operator CLI. Token is read from environment, never URL/argv/output."""
import json
import datetime as dt
import os
import urllib.request
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('Refusing to forward admin authorization across redirects')



def clean_summary(value):
    # Only print bounded aggregate fields; never echo arbitrary server text/IDs.
    def count(number):
        if type(number) is not int or not 0 <= number <= 2**53 - 1:
            raise ValueError('invalid aggregate')
        return number
    if not isinstance(value, dict) or value.get('timezone') != 'Asia/Shanghai' or value.get('retentionDays') != 90:
        raise ValueError('invalid summary')
    rows = value.get('daily')
    if not isinstance(rows, list) or len(rows) > 90:
        raise ValueError('invalid days')
    daily = []
    for row in rows:
        day = row['date']
        if not isinstance(day, str) or dt.date.fromisoformat(day).isoformat() != day:
            raise ValueError('invalid date')
        daily.append({'date': day, 'activeIds': count(row['activeIds']), 'usageWindows': count(row['usageWindows'])})
    return {'timezone': 'Asia/Shanghai', 'retentionDays': 90,
            'retainedConsentingIds': count(value['retainedConsentingIds']), 'daily': daily,
            'definition': '仅同意参与者；标识不等于人数；使用时段每标识每30分钟去重。'}


def main():
    base = os.environ.get('QJ_USAGE_ADMIN_URL', '').rstrip('/')
    url = urlsplit(base)
    if (url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ['localhost', '127.0.0.1', '::1'])) or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise SystemExit('Set QJ_USAGE_ADMIN_URL to operator HTTPS base or SSH-forwarded loopback')
    token = os.environ.get('QJ_USAGE_ADMIN_TOKEN', '')
    if len(token.encode()) < 32:
        raise SystemExit('Set a private admin token in the operator environment')
    request = urllib.request.Request(base + '/v1/admin/summary', headers={'Authorization': 'Bearer ' + token})
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=10) as response:
            body = response.read(1_000_001)
        if len(body) > 1_000_000:
            raise ValueError('oversized response')
        result = clean_summary(json.loads(body))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except Exception:
        raise SystemExit('无法读取受保护汇总；请检查私密环境、网络及服务状态（不输出凭据或原始错误）') from None


if __name__ == '__main__':
    main()
