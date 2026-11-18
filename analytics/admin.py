"""Private operator CLI. Token is read from environment, never URL/argv/output."""
import json
import os
import urllib.request
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('Refusing to forward admin authorization across redirects')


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
        result = json.loads(body)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except Exception:
        raise SystemExit('无法读取受保护汇总；请检查私密环境、网络及服务状态（不输出凭据或原始错误）') from None


if __name__ == '__main__':
    main()
