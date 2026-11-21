#!/usr/bin/env python3
"""有限发现官方数字报链接；只写外部inbox候选，不下载全文、不改生产库。"""
from __future__ import annotations
import argparse, datetime as dt, hashlib, html.parser, json, os, pathlib, re, tempfile, time
import urllib.request, urllib.error, urllib.robotparser, urllib.parse
REPO=pathlib.Path(__file__).resolve().parent.parent
BASE='https://paper.people.com.cn'
AGENT='QingjinMaterialIndex/1.0'
MAX_BYTES=768*1024
ARTICLE=re.compile(r'^/rmrb/(?:pc|pad)/content/(20\d{4})/(\d{2})/content_(\d{6,12})\.html$')
def now():return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec='seconds')
def inbox_directory(value):
 target=pathlib.Path(value).absolute()
 if any(p.is_symlink() for p in [target,*target.parents]):raise ValueError('inbox不可为符号链接路径')
 target=target.resolve()
 if target==REPO or target.is_relative_to(REPO):raise ValueError('inbox必须在开发树外，禁止修改运行时JSON')
 return target

def write_json(path,value):
 if any(p.is_symlink() for p in [path,*path.parents]):raise ValueError('输出路径不可为符号链接')
 path.parent.mkdir(parents=True,exist_ok=True)
 if path.is_symlink():raise ValueError('拒绝写符号链接')
 fd,tmp=tempfile.mkstemp(prefix='.metadata-',dir=path.parent)
 try:
  with os.fdopen(fd,'w') as stream:json.dump(value,stream,ensure_ascii=False,indent=2);stream.write('\n')
  os.replace(tmp,path)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):return None
class IndexLinks(html.parser.HTMLParser):
 def __init__(self,index):super().__init__(convert_charrefs=True);self.index=index;self.active=None;self.text=[];self.items={}
 def handle_starttag(self,tag,attrs):
  if tag!='a':return
  self.active=None;self.text=[];href=dict(attrs).get('href','')
  u=urllib.parse.urlsplit(urllib.parse.urljoin(self.index,href))
  m=ARTICLE.fullmatch(u.path)
  if u.scheme=='https' and u.netloc=='paper.people.com.cn' and not u.query and not u.fragment and m:
   self.active=(f'pd-{m[1]}{m[2]}-{m[3]}',BASE+u.path.replace('/pad/','/pc/'))
 def handle_data(self,text):
  if self.active:self.text.append(text)
 def handle_endtag(self,tag):
  if tag=='a' and self.active:
   key,url=self.active;title=re.sub(r'\s+',' ',''.join(self.text)).strip()[:100]
   self.items[key]={'id':key,'url':url,'titleHint':title,'status':'candidate-only'};self.active=None

def discover(inbox,day,opener=None,pause=time.sleep):
 inbox=inbox_directory(inbox);state_path=inbox/'state/discovery.json'
 prior=json.loads(state_path.read_text()) if state_path.exists() else {}
 if prior.get('nextAllowedAt') and dt.datetime.fromisoformat(prior['nextAllowedAt'])>dt.datetime.now(dt.timezone.utc):return {'status':'backoff','nextAllowedAt':prior['nextAllowedAt']}
 if prior.get('lastSuccessDay')==day.isoformat():return {'status':'already-discovered','day':day.isoformat()}
 index=f'{BASE}/rmrb/pc/layout/{day:%Y%m}/{day:%d}/node_01.html'
 opener=opener or urllib.request.build_opener(NoRedirect())
 audit=[]
 def get(url):
  request=urllib.request.Request(url,headers={'User-Agent':AGENT,'Accept':'text/html,text/plain'})
  with opener.open(request,timeout=15) as response:
   if response.geturl()!=url:raise ValueError('重定向未授权，停止发现')
   body=response.read(MAX_BYTES+1)
   if len(body)>MAX_BYTES:raise ValueError('资源超过大小限制')
   audit.append({'url':url,'status':response.status,'sha256':hashlib.sha256(body).hexdigest()})
   return body
 try:
  try:robots=get(BASE+'/robots.txt')
  except urllib.error.HTTPError as error:
   audit.append({'url':BASE+'/robots.txt','status':error.code})
   if error.code!=404:raise
   robots=b''
  rp=urllib.robotparser.RobotFileParser();rp.parse(robots.decode('utf-8',errors='replace').splitlines())
  if robots and not rp.can_fetch(AGENT,index):raise PermissionError('robots禁止此路径，不抓取')
  pause(3);body=get(index);parser=IndexLinks(index);parser.feed(body.decode('utf-8',errors='replace'))
  existing={}
  candidate_path=inbox/'candidates/index.json'
  if candidate_path.exists():existing={x['id']:x for x in json.loads(candidate_path.read_text()).get('items',[])}
  before=len(existing)
  for key,value in list(parser.items.items())[:40]:
   if key not in existing:existing[key]={**value,'discoveredAt':now(),'indexUrl':index,'indexSha256':hashlib.sha256(body).hexdigest()}
  if len(existing)>2000:raise ValueError('候选库超过2000条，需要人工归档')
  write_json(candidate_path,{'kind':'qingjin-people-candidates','items':list(existing.values())})
  result={'status':'candidate-only','day':day.isoformat(),'discovered':len(parser.items),'newCandidates':len(existing)-before,'reviewedArticles':0,'productionChanges':0,'requests':audit,'lastSuccessDay':day.isoformat(),'at':now()}
 except Exception as error:
  code=getattr(error,'code',None)
  delay=3600 if code==429 else 600
  result={'status':'stopped','httpStatus':code,'reason':type(error).__name__,'requests':audit,'productionChanges':0,'nextAllowedAt':(dt.datetime.now(dt.timezone.utc)+dt.timedelta(seconds=delay)).isoformat(),'at':now()}
 write_json(state_path,result);return result
if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--inbox',default='/workspace/qingjin-people-inbox');parser.add_argument('--day',default=now()[:10]);args=parser.parse_args()
 print(json.dumps(discover(args.inbox,dt.date.fromisoformat(args.day)),ensure_ascii=False,indent=2))
