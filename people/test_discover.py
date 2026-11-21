import datetime as dt, importlib.util, io, json, pathlib, tempfile, unittest, urllib.error
spec=importlib.util.spec_from_file_location('people_discover',pathlib.Path(__file__).with_name('discover.py'));D=importlib.util.module_from_spec(spec);spec.loader.exec_module(D)
class Response(io.BytesIO):
 status=200
 def __init__(self,url,body):super().__init__(body);self.url=url
 def geturl(self):return self.url
class Opener:
 def __init__(self,robots=None,error=None,body=None):self.calls=[];self.robots=robots;self.error=error;self.body=body or b'<a href="/rmrb/pc/content/202607/19/content_30169597.html">real title</a><a href="https://evil.test/a">bad</a>'
 def open(self,request,timeout):
  url=request.full_url;self.calls.append(url)
  if url.endswith('robots.txt'):
   if self.robots is None:raise urllib.error.HTTPError(url,404,'not found',{},None)
   return Response(url,self.robots)
  if self.error:raise self.error
  return Response(url,self.body)
class DiscoveryTests(unittest.TestCase):
 def setUp(self):self.temp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.temp.name);self.day=dt.date(2026,7,19)
 def tearDown(self):self.temp.cleanup()
 def test_metadata_dedup_no_fulltext_and_no_repeat_same_day(self):
  opener=Opener();out=D.discover(self.root,self.day,opener,lambda _:None);self.assertEqual(out['newCandidates'],1);self.assertEqual(out['reviewedArticles'],0);self.assertEqual(out['productionChanges'],0);self.assertEqual(len(opener.calls),2)
  value=json.loads((self.root/'candidates/index.json').read_text());self.assertEqual(len(value['items']),1);self.assertNotIn('summary',value['items'][0]);self.assertNotIn('body',value['items'][0]);self.assertIn('indexSha256',value['items'][0]);self.assertEqual(D.discover(self.root,self.day,opener,lambda _:None)['status'],'already-discovered');self.assertEqual(len(opener.calls),2)
 def test_robots_denial_stops_before_layout(self):
  opener=Opener(robots=b'User-agent: *\nDisallow: /rmrb/');out=D.discover(self.root,self.day,opener,lambda _:None);self.assertEqual(out['status'],'stopped');self.assertEqual(len(opener.calls),1);self.assertFalse((self.root/'candidates/index.json').exists())
 def test_429_backoff_preserves_last_good(self):
  (self.root/'candidates').mkdir();good='{"items":[]}';(self.root/'candidates/index.json').write_text(good)
  opener=Opener(error=urllib.error.HTTPError('https://paper.people.com.cn/',429,'rate',{},None));out=D.discover(self.root,self.day,opener,lambda _:None);self.assertEqual(out['httpStatus'],429);count=len(opener.calls);self.assertEqual(D.discover(self.root,self.day,opener,lambda _:None)['status'],'backoff');self.assertEqual(len(opener.calls),count);self.assertEqual((self.root/'candidates/index.json').read_text(),good)
 def test_timeout_and_404_not_treated_as_verified(self):
  for error in [TimeoutError(),urllib.error.HTTPError('https://paper.people.com.cn/',404,'missing',{},None)]:
   state=self.root/'state/discovery.json'
   if state.exists():state.unlink()
   out=D.discover(self.root,self.day,Opener(error=error),lambda _:None);self.assertEqual(out['status'],'stopped');self.assertEqual(out['productionChanges'],0);self.assertFalse((self.root/'ready').exists())
 def test_oversize_and_bad_source_are_not_importable(self):
  out=D.discover(self.root,self.day,Opener(body=b'x'*(D.MAX_BYTES+1)),lambda _:None);self.assertEqual(out['status'],'stopped');self.assertFalse((self.root/'candidates/index.json').exists())
  state=self.root/'state/discovery.json';state.unlink();out=D.discover(self.root,self.day,Opener(body=b'<a href="https://paper.people.com.cn.evil.test/rmrb/pc/content/202607/19/content_30169597.html">evil</a>'),lambda _:None);self.assertEqual(out['discovered'],0)
 def test_output_cannot_touch_repository_or_follow_symlink(self):
  with self.assertRaises(ValueError):D.inbox_directory(D.REPO/'data')
  (self.root/'link').symlink_to(self.root,target_is_directory=True)
  with self.assertRaises(ValueError):D.inbox_directory(self.root/'link')
  with self.assertRaises(ValueError):D.write_json(self.root/'link/a.json',{})
if __name__=='__main__':unittest.main(verbosity=2)
