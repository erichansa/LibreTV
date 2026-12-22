import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { cmsRequestHeaders, filterAdultResults, parseSearchList } from '@/lib/cms-parser';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { NextResponse } from 'next/server';

// Reuse the site's session and upstream checks. No credentials in the client.
export async function POST(req: Request) {
  const denied = guardRequest(req);
  if (denied) return denied;
  try {
    const { source, page: num, type, tag, sort, actor, castFilter } = await req.json();
    if (!Number.isInteger(num) || num < 1 || num > 1000) return new Response(null,{status:400});
    if (source) {
      if (typeof source.url !== 'string' || source.isAdult || !(await checkUpstreamAllowed(source.url)).ok)
        return NextResponse.json({error:'片源不可用'}, {status:400});
      const api = new URL(source.url);
      api.searchParams.set('ac','videolist');
      api.searchParams.set('pg',String(num));
      if(typeof actor==='string' && actor.trim())api.searchParams.set(castFilter?'actor':'wd',actor.trim().slice(0,80));
      const response = await fetchUpstream(api.href,{headers:cmsRequestHeaders(),timeoutMs:6500,retries:0});
      if (!response.ok) throw Error();
      const raw = await response.json();
      const aliases = new Map<string,string[]>();
      const cast = new Map<string,string>();
      if(Array.isArray(raw.list)){
        for(const row of raw.list){
          cast.set(String(row?.vod_id),String(row?.vod_actor||'').slice(0,550));
          const names = [row?.vod_en,row?.vod_sub].filter(x=>typeof x==='string').join('|');
          aliases.set(String(row?.vod_id),names.slice(0,240).split(/[|,，、/]/).filter(Boolean).slice(0,6));
        }
      }
      const items = filterAdultResults(parseSearchList(raw,source),true).map(it=>({
        ...it,cast:cast.get(it.vodId),title:it.name,cover:it.pic,rating:'',note:it.remarks||it.year,id:it.vodId,aliases:aliases.get(it.vodId)
      }));
      return NextResponse.json({items,more:raw.pagecount ? num < Number(raw.pagecount) : items.length>0});
    }
    const query = new URLSearchParams({
      type:type==='tv'?'tv':'movie',tag:String(tag||'热门').slice(0,20),
      sort:sort==='time'?'time':sort==='rank'?'rank':'recommend',
      page_limit:'20',page_start:String((num-1)*20)
    });
    const key='lg:catalog:'+query.toString();
    const cached=getCache<unknown[]>(key);
    if(cached) return NextResponse.json({items:cached,more:cached.length===20});
    const res=await fetchUpstream('https://movie.douban.com/j/search_subjects?'+query.toString(),{
      headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',Referer:'https://movie.douban.com/'},
      timeoutMs:6000,retries:0
    });
    if(!res.ok) throw Error();
    const result=await res.json();
    if(!Array.isArray(result.subjects)) throw Error();
    const items=result.subjects.map((s:{title:string;cover:string;rate:string;id:string})=>({
      title:s.title,cover:s.cover,rating:s.rate,id:s.id
    }));
    if(items.length) setCache(key,items,600000);
    return NextResponse.json({items,more:items.length===20});
  } catch {
    return NextResponse.json({error:'片单暂时无法加载'}, {status:502});
  }
}

// Standalone document for webOS 4.x. No Next client runtime or external scripts.
export function GET() {
  return new Response(page, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
  } });
}

const page = String.raw`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LibreTV · LG 客厅版</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:4% 6%;background:#0b1120 radial-gradient(ellipse at 86% 0,#173e49,transparent 58%) fixed;color:#f5f8ff;font:24px/1.5 Arial,sans-serif;min-height:100vh}
header{border-bottom:1px solid #344256;padding-bottom:18px;margin-bottom:32px;font-size:32px;font-weight:bold}
b{color:#62efd0}small{float:right;color:#b1c6d6;font-size:19px;font-weight:400;padding-top:10px}
h1{font-size:38px;margin:12px 0 22px}
p,#msg{color:#b5c8dc;margin:14px 0}
input,button{background:#1c2a40;color:white;border:2px solid #34465d;border-radius:12px;font:inherit;padding:13px 20px;margin:6px 12px 8px 0;vertical-align:middle;cursor:pointer}
input{width:53%;background:#080f1c;cursor:text}
.primary{background:#60e5c7;color:#092332;border-color:transparent;font-weight:bold}
:focus{outline:4px solid white;outline-offset:3px}
button:focus{background:#fff;color:#0b1528}
#list button{width:31%;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#list span{display:block;color:#9eb9d0;font-size:19px}
#list button:focus span{color:#29546b}
video{width:100%;height:62vh;background:black}
[hidden]{display:none!important}
@media(max-width:850px){body{font-size:18px}#list button,input{width:96%}small{font-size:15px}}
body{padding:2% 4%;font-size:1.55vw;background-color:#080e19}
header{margin-bottom:1vw;padding-bottom:1vw;font-size:2.2vw}
header small{font-size:1.25vw}
button,input{font-size:1.5vw;padding:.55vw 1.15vw;margin:.35vw .7vw .35vw 0}
#bar{float:right}
#channels button,#filters button{background:transparent;border-color:transparent;color:#bbcadc}
#channels button{font-weight:bold;font-size:1.8vw}
#channels .selected,#filters .selected{color:#62efd0;background:#15393e}
#channels button:focus,#filters button:focus,button:focus{background:#e2fff9;color:#081324;outline:3px solid #5de8ce}
#filters{clear:both;margin:.5vw 0}
#filters button{padding:.32vw .85vw;margin-right:.45vw}
#msg{font-size:1.32vw;margin:.6vw 0 1vw}
#wall{margin-right:-1.3vw}
.poster{display:inline-block;width:15.15%;padding:0;margin:0 1.5% 1.6vw 0;vertical-align:top;background:transparent;border:none;text-align:left;border-radius:.7vw}
.poster:focus{box-shadow:0 0 0 .22vw #66f1d2}
.art{display:block;position:relative;height:19.2vw;background:linear-gradient(150deg,#345367,#121f36);overflow:hidden;border-radius:.65vw}
.poster:nth-child(3n+2) .art{background:linear-gradient(135deg,#604051,#231c38)}
.poster:nth-child(3n) .art{background:linear-gradient(155deg,#245655,#122531)}
.art i{position:absolute;left:8%;top:32%;width:84%;font-weight:bold;font-size:1.6vw;color:#fff;text-align:center;font-style:normal}
.art img{position:absolute;width:100%;height:100%;left:0;top:0;object-fit:cover}
.art strong{position:absolute;bottom:.5vw;right:.45vw;background:rgba(5,12,22,.86);color:#ffdc87;padding:.2vw .5vw;border-radius:.35vw;font-size:1.12vw;max-width:94%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.caption{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:1.42vw;padding:.55vw .32vw}
#more{width:100%;margin-bottom:4vw}
#resultsBack{margin-bottom:1vw}
#search{clear:both}
@media(max-width:850px){body,button,input,#msg,#channels button{font-size:17px}header{font-size:23px}header small{font-size:13px}.poster{width:31.8%}.art{height:40vw}.caption,.art i{font-size:16px}.art strong{font-size:13px}#bar{float:none}button{padding:7px}}
#sorts button.selected{background:#62efd0;color:#092332}#sorts button:focus{outline:4px solid white}
#sorts{display:inline-block}#filters{display:block}
#search{padding:.75vw 0}
#guide{font-size:1.28vw;color:#b5c8dc;margin:.45vw 0}
#suggest button{width:32%;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#suggest button:first-child{border-color:#62efd0}
#kw{width:43%}
@media(max-width:850px){#kw{width:95%}#suggest button{width:46%}#guide{font-size:16px}}
#tools button{font-size:1.32vw}
#filmLabel{margin:.8vw 0 .2vw;font-size:1.24vw;color:#b5c8dc}
#films button{color:#70edda;border-color:#28505a}
#films button:focus{color:#081324}
#list span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#choices button:focus,#byActor:focus,#byTitle:focus{outline:4px solid white}
@media(max-width:850px){#tools button,#filmLabel{font-size:16px}}
</style></head>
<body><header>Libre<b>TV</b><small>LG　/　客厅版</small></header>
<noscript>请开启浏览器的 JavaScript 功能。</noscript>
<section id="login" hidden><h1>欢迎回来</h1><form id="auth"><input id="pw" type="password" placeholder="输入原站访问密码" aria-label="访问密码" required><button class="primary">进入</button></form></section>
<section id="home" hidden>
<div id="bar"><button id="find">搜索</button><button id="settings">片源</button></div>
<form id="search" hidden><div><button id="byTitle" type="button" class="primary">片名</button><button id="byActor" type="button">演员</button></div><input id="kw" placeholder="首字母 / 英文 · lldq / bat" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="影片名称" required maxlength="100"><button class="primary">智能搜索</button><button type="button" id="literal">按原文搜</button><button type="button" id="extend">扩充片库</button><div id="guide" role="status"></div><div id="suggest"></div></form>
<div id="config" hidden><p id="count"></p><input id="url" placeholder="点播 API 或订阅网址" aria-label="片源网址"><button id="add">加点播源</button><button id="sub">加订阅</button><button id="clear">清除本机添加项</button></div>
</section>
<section id="detail" hidden><button id="back">‹ 返回搜索</button><h1 id="title"></h1><div id="episodes"></div></section>
<section id="player" hidden><video id="v" controls playsinline tabindex="0"></video><br><button id="stop">‹ 返回选集</button><button id="play" class="primary">播放 / 暂停</button><button id="full">全屏</button><button id="next">下一集</button><button id="mode">切换线路</button></section>
<div id="catalog" hidden><div id="channels"></div><div id="sorts"></div><div id="filters"></div></div>
<button id="resultsBack" hidden>‹ 返回片库</button>
<div id="tools" hidden><button id="fkind">类型</button><button id="fyear">年份</button><button id="farea">地区</button><button id="fsource">片源</button><button id="forder">排序</button><button id="allFilters">重置</button><div id="choices"></div>
<div id="filmLabel" hidden>代表作 · 点片名另查片源</div><div id="films"></div></div>
<div id="msg" role="status">正在连接 LibreTV…</div>
<button id="retry" onclick="location.reload()">重新加载</button>
<div id="grid" hidden><div id="wall"></div><button id="more">加载更多 ↓</button></div><div id="list"></div><button id="actorMore" hidden>继续查找作品 ↓</button>
<script>
(function(){
'use strict';
function el(id){return document.getElementById(id);}
function msg(s){el('msg').textContent=s;}
window.onerror=function(){msg('页面运行异常，请重新加载。');el('retry').hidden=false;};
var screen='',sources=[],extra=[],subs=[],items=[],eps=[],idx=0,proxy=false,last,serial=0,v=el('v');
var enc=encodeURIComponent;
function show(id){
  serial++;
  screen=id;
  ['login','home','detail','player'].forEach(function(x){el(x).hidden=x!==id;});
  el('list').hidden=id!=='home';
  el('resultsBack').hidden=id!=='home'||!results;
  el('tools').hidden=id!=='home'||!results;
  el('actorMore').hidden=id!=='home'||!results||!resultActor||!hasNext;
  el('grid').hidden=el('catalog').hidden=id!=='home'||results;
  el('retry').hidden=true;
  msg(''); window.scrollTo(0,0);
}
function request(path,data,done,fail){
  var token=serial,x=new XMLHttpRequest();
  x.open(data?'POST':'GET',path==='@catalog'?'/LG':'/api/'+path,true); x.timeout=65000;
  if(data)x.setRequestHeader('Content-Type','application/json');
  function bad(s){if(token!==serial)return;if(fail)fail(s);else{msg(s);el('retry').hidden=false;}}
  x.onerror=x.ontimeout=function(){bad('连接超时或网络异常');};
  x.onload=function(){
    if(token!==serial)return;
    var a;
    try{a=JSON.parse(x.responseText);}catch(e){bad('服务返回异常 · '+x.status);return;}
    if(x.status===401){show('login');el('pw').focus();msg(a.error||'请重新登录');return;}
    if(x.status!==200){bad(a.error||'请求失败 · '+x.status);return;}
    done(a);
  };
  x.send(data?JSON.stringify(data):null);
}
function valid(s){return /^https?:\/\//i.test(s);}
function merge(arr){
  (arr||[]).forEach(function(s){
    if(!s||s.isAdult||!valid(s.url)||sources.some(function(a){return a.url===s.url;}))return;
    sources.push({name:s.name||'点播源',url:s.url,detail:s.detail,key:'lg_'+sources.length});
  });
}
function ready(errors){
  var n=sources.length;
  el('count').textContent='已载入 '+n+' 个点播源，每次最多搜索前 50 个。';
  if(errors)el('count').textContent+=' 有 '+errors+' 个订阅加载失败。';
  sourceIndex=0;resetWall('channels',['movie','tv','cms'].indexOf(type));
}
function boot(){
  batch=0;indexRun++;results=false;generation++;show('loading');msg('正在读取站点设置…');
  request('status',null,function(a){
    if(!a.passwordRequired){msg('请先在服务器配置访问密码。');return;}
    if(!a.verified){show('login');el('pw').focus();return;}
    readTitles();
    try{extra=JSON.parse(localStorage.getItem('lg.sources')||'[]');}catch(e){extra=[];}
    sources=[];merge(extra.filter(function(s){return !s.sub;}));merge(a.defaultSources);
    subs=extra.filter(function(s){return s.sub;}).concat(a.defaultSubscriptions||[]);
    var remaining=subs.length,errors=0;
    function finish(){show('home');ready(errors);}
    if(!remaining){finish();return;}
    msg('正在读取片源订阅…');
    subs.forEach(function(s){
      request('source-list?url='+enc(s.url||s),null,function(a){merge(a.sources);if(!--remaining)finish();},function(){errors++;if(!--remaining)finish();});
    });
  });
}
el('auth').onsubmit=function(e){
  e.preventDefault();serial++;msg('正在验证…');
  request('auth',{password:el('pw').value},boot);el('pw').value='';
};
el('settings').onclick=function(){el('config').hidden=!el('config').hidden;if(!el('config').hidden)el('url').focus();};
function save(arr){
  try{localStorage.setItem('lg.sources',JSON.stringify(arr));}catch(e){msg('浏览器无法保存片源，请允许网站存储。');return;}
  el('url').value='';items=[];el('list').textContent='';boot();
}
function add(sub){
  var u=el('url').value.trim();
  if(!valid(u)){msg('请输入完整的 http 或 https 网址');return;}
  if(extra.some(function(s){return s.url===u;})){msg('此地址已添加');return;}
  save([{url:u,name:'自选 '+(extra.length+1),sub:sub}].concat(extra));
}
el('add').onclick=function(){add(false);};el('sub').onclick=function(){add(true);};
el('clear').onclick=function(){if(confirm('清除 LG 页面手动添加的全部地址？'))save([]);};
function button(parent,label,fn,info){
  var b=document.createElement('button');b.textContent=label;b.onclick=fn;
  if(info){var t=document.createElement('span');t.textContent=info;b.appendChild(t);}
  el(parent).appendChild(b);return b;
}
var results=false;
var type='movie',tag='热门',sort='recommend',pg=0,busy=false,more=true,seen={},generation=0,chosen=null,scrollY=0,sourceIndex=0;
var labels={movie:['全部','华语','欧美','韩国','日本','动作','喜剧','爱情','科幻','悬疑','动画','纪录片'],tv:['全部','国产剧','美剧','韩剧','日剧','英剧','港剧','日本动画','综艺','纪录片']};
var picks={movie:'流浪地球|我不是药神|长安三万里|哪吒之魔童降世|飞驰人生|热辣滚烫|无名之辈|人生大事|万里归途|你好，李焕英|疯狂的石头|让子弹飞|功夫|大话西游|英雄|千与千寻|龙猫|寻梦环游记|星际穿越|盗梦空间|阿甘正传|海上钢琴师|楚门的世界|怦然心动',tv:'漫长的季节|繁花|琅琊榜|庆余年|甄嬛传|知否知否应是绿肥红瘦|去有风的地方|开端|狂飙|三体|隐秘的角落|我的阿勒泰|人世间|大江大河|父母爱情|山海情|士兵突击|武林外传|家有儿女|西游记|请回答1988|老友记|神探夏洛克|生活大爆炸'};
function menu(id,arr,current,fn){
  el(id).textContent='';
  arr.forEach(function(label,i){
    var b=button(id,label,function(){fn(i,label);});
    b.className=i===current?'selected':'';
    b.setAttribute('aria-pressed',String(i===current));
  });
}
function menus(){
  menu('channels',['电影','电视剧','片源更新'],['movie','tv','cms'].indexOf(type),function(i){
    type=['movie','tv','cms'][i];tag='热门';sort='recommend';resetWall('channels',i);
  });
  el('sorts').hidden=type==='cms';
  if(type==='cms'){
    menu('filters',sources.map(function(s){return s.name;}),sourceIndex,function(i){sourceIndex=i;resetWall('filters',i);});
    return;
  }
  menu('sorts',['热门','最新','高分'],['recommend','time','rank'].indexOf(sort),function(i){
    sort=['recommend','time','rank'][i];resetWall('sorts',i);
  });
  menu('filters',labels[type],tag==='热门'?0:labels[type].indexOf(tag),function(i,s){tag=i?s:'热门';resetWall('filters',i);});
}
function resetWall(row,index){
  generation++;el('more').removeAttribute('data-retry');busy=false;pg=0;seen={};more=true;chosen=null;
  el('retry').hidden=true;el('wall').textContent='';el('search').hidden=true;el('config').hidden=true;
  menus();el(row).children[index].focus();loadPage();
}
function render(arr,src){
  var count=0;
  learn(arr);
  arr.forEach(function(it){
    if(!it.title)return;
    var key='k'+(it.id||it.title);
    if(seen[key])return;
    seen[key]=true;count++;
    var b=button('wall','',function(){
      chosen=b;scrollY=window.pageYOffset;el('kw').value=it.title;
      if(src){openItem({vodId:it.id,name:it.title,sourceKey:src.key,sourceUrl:src.url},b);return;}
      searchTitle(it.title);
    });
    b.className='poster';b.setAttribute('aria-label',it.title);
    var art=document.createElement('span');art.className='art';b.appendChild(art);
    var title=document.createElement('i');title.textContent=it.title;art.appendChild(title);
    if(valid(it.cover)){
      var image=document.createElement('img');image.alt='';image.hidden=true;
      image.onload=function(){image.hidden=false;};image.onerror=function(){image.hidden=true;};
      art.appendChild(image);image.setAttribute('data-src','/api/proxy?url='+enc(it.cover));
    }
    if(it.note||(it.rating&&Number(it.rating)>0)){
      var badge=document.createElement('strong');badge.textContent=it.note||'★ '+it.rating;art.appendChild(badge);
    }
    var name=document.createElement('span');name.className='caption';name.textContent=it.title;b.appendChild(name);
    b.onfocus=function(){if(el('more').getBoundingClientRect().top<window.innerHeight*1.35)loadPage();};
  });
  photos();return count;
}
function photos(){
  var images=el('wall').querySelectorAll('img[data-src]');
  for(var i=0;i<images.length;i++){
    var img=images[i],r=img.getBoundingClientRect();
    if(r.top<window.innerHeight*1.7&&r.bottom>-window.innerHeight){
      img.src=img.getAttribute('data-src');img.removeAttribute('data-src');
    }
  }
}
function browsing(){return screen==='home'&&!el('catalog').hidden;}
var scrollTimer,manualRetry=false;
window.addEventListener('scroll',function(){
  if(!browsing()||scrollTimer)return;
  scrollTimer=setTimeout(function(){
    scrollTimer=null;if(!browsing())return;
    photos();
    if(!manualRetry&&window.pageYOffset>0&&el('more').getBoundingClientRect().top<window.innerHeight*1.4)loadPage();
  },100);
});
function notice(s){
  el('more').textContent=s;
  msg((sources.length?'':'尚未配置片源 · 请选择右上角「片源」添加。 ')+
    (type==='cms'?(sources[sourceIndex]||{}).name||'片源更新':(type==='movie'?'电影':'电视剧')+' · '+(tag==='热门'?'全部':tag))+
    '　共 '+el('wall').children.length+' 部　　方向键选片 · 确认打开');
}
function loadPage(){
  if(!browsing()||busy||!more)return;
  var src=type==='cms'?sources[sourceIndex]:null;
  if(type==='cms'&&!src){more=false;notice('请先添加片源');return;}
  var g=generation;
  busy=true;manualRetry=false;notice('正在加载…');
  function finish(data){
    if(g!==generation)return;
    var list=data.items||[];
    var old=el('wall').children.length;
    if(!list.length&&!pg){fallback();return;}
    var added=render(list,src);
    pg++;busy=false;more=!!added&&data.more!==false&&pg<1000;
    notice(more?'加载更多 ↓':'已到底 · 返回顶部');
    if(added&&document.activeElement===el('more'))el('wall').children[old].focus();
  }
  function fallback(){
    if(g!==generation)return;
    if(pg||src){
      busy=false;manualRetry=true;notice('加载失败 · 按确认重试');return;
    }
    function backup(rows,label){
      if(g!==generation)return;
      busy=false;more=false;render(rows,null);notice('重新加载当前筛选');
      msg('当前筛选暂不可用，显示'+label+'。'+(sources.length?' 可切换「片源更新」。':' 请先添加片源再播放。'));
      el('more').setAttribute('data-retry','1');
    }
    function local(){
      if(g!==generation)return;
      if(sources.length&&tag==='热门'&&sort==='recommend'){
        request('@catalog',{source:sources[0],page:1},function(a){
          if(g!==generation)return;
          if(!a.items||!a.items.length){titles();return;}
          type='cms';sourceIndex=0;src=sources[0];menus();el('channels').children[2].focus();
          finish(a);msg('榜单未响应，已切换到「片源更新」 · '+src.name);
        },titles);
      }else titles();
    }
    function titles(){backup(picks[type].split('|').map(function(title){return {title:title};}),'精选片名');}
    request('hot-list?id='+(type==='movie'?'douban_movie_weekly':'douban_tv_chinese'),null,function(a){
      if(a.items&&a.items.length)backup(a.items,'本周榜单');else local();
    },local);
  }
  el('more').removeAttribute('data-retry');
  request('@catalog',{source:src,type:type,tag:tag,sort:sort,page:pg+1},finish,fallback);
}
el('more').onclick=function(){
  if(this.getAttribute('data-retry')){resetWall('channels',type==='movie'?0:1);return;}
  if(more)loadPage();else{el('channels').children[['movie','tv','cms'].indexOf(type)].focus();window.scrollTo(0,0);}
};
// U+4E00..U+9FFF. Single-character initials generated using ICU 76 Han-Latin; Latin-ASCII.
// Include alternate readings for titles containing polyphonic characters.
var han='ydkqsxhwzssxjbymgcczqpssqbycdscdqldylybsgjgyqzjjfgcclzzbwdwzjljpfyynwjjtmyyzwzhflyppqhgccyyymjqyxxgjxhsdsjnjjsmhmlzrxyfsngsyczqzggllyjlmyzssecykyyhqwjssggyxyqyjtwkdjhychmyxjtlxjyqbyxdldwrrjjwysrldzjpcbzjjbrcfslbczstzfxxthtrqggbdlyccscymmrfcyqzpwwjjyfcrwfdfzqpyddwyxkyjawjffxjpdftzyhhycyswccyqsclcxxwzzxnbgnnxbxlzsqcbsjpysyzdhmdzbqbzcwdzzyytzhbtsyyfzgntnxqywqskbphhlxgybfmjnbjhhgqtjcysxstkzglyckglysmzxyalmeldccxgzyrcxsdltjzcqkcnnjwhjczzcqljststbnxbtyxceqxgkwjyflzqlyhjqspsfxlfpbyqxxxydcczylllsjxfhjxpjbcffyabyxbhczbjyclwlczggbtssmdtjcxpthyqtgjjscjfzkjzjqnlzwlslhdzbwjncjzyzsqnycqyrzcjjwybrtwpyftwexcskdzctbxhyzcyyjxzcfbzzmjyxxcdczottbzljwfckszsxfyrlnyjmbdthjxsqjccsbxyytsyfbjdztgbcnclcyzzbsacyzzscjcshzqydxlbpjllmqxtydzxsqjtzpxlcglqccwjbhctdjjsfxjejjtlbgxsxjmyjjqpfzasyjncydjxkjcdjszcbartcclnjqmwnqnclllkbybzzsyhqcltwlccrshllzntylnewyzyxczxxgdkdmtcedejtsyys_dqdfmsd_jlhrwnqlybglxhlgtgxbqjdzfyjsjyjcjmrnymgrcjczgjmzmgxmmryxkjnymsgmzjymklfxmbdtgfbhcjhkylpfmdxlqjjsmtqgzsjlqdldgjycalcmzcsdjllnxdjffffjczfmzffpfkhkgdpqxktacjdhhzdddrrcfqyjkqccwjdxhwjlyllzgcfcqdsmlzpbjjplsbcjggdckkdezsqsckjgcgkdjtjllzycxklqscgjcltfpcqczgwbjdqsdjjbyjhsjddwgfsjgdkccctllpspkjgqjhzzljplgjgjjthjjyjzcjmlzlyqbgjwmljkxzdznjqsyzmljlljkywxmkjlhskjgbmclyymkxjqlbmclkmdxxkwyxwslmlpsjqjcqxyjfjtjdxmxxllcrqbsyjbgwywxggbcyxpjtgpepfgdjgbhbnsfjyzjkjkhxqfgqzkfhygkhdgllsdjjxpqykybnqsxqnszswhbsxwhxwbzzxdmndjbsbkbbzklylxgwxjjwaqzmywsjqlcjxxjqwjeqxscwetlzhlyyysdzpyqyzcmtlshtzcfycyxyljsdcjjagyslcllyyysglrqqeldxzsccccadycjysfsgbfrsszqsbxxpsjwsdrckgjlgdkzjzbdktcsyqpyhstcldjlhmxmcgxyzhjdctmhltxzxylamohyjcltyfbqqjbfbdfehtksqhzywwcnxxcdwhhwgyjlegmdmcwgfjhcsntfydolbygwqwesjpwnmlrydzsztxyqpzgcwxhnxpyxshmdqjhztdppbfyhzhhjyfdzwkgkzbldntsxhqeegzxylzmmzyjzgszxhhkhtxexxgylyapsthxdwhzydpxagkydxbhnhxkdfjnmyhylpmgocslnzhkxxlbzzlbmlsfbhhgsgyyggbhscyajtxwlxtzqcwzydqdqmmhdqllszhlsjzwfjhqswscelqazynytlsxthaznkzzsdhlacxtwwcsgqqtddyzbcchyqzflxpslzygpzsznglydqcbdlxjtctajdkywnsyzljhhdzcwnyyzyomhychhhxhjkzwsxhdnxlyscqydpclyzwmypbkxyjlkzhtyhsxqsyshxasmchkdscrswjpwqsgzjlwwschs_hsqnhzsngndaqtbaalzzmsstdqjcjktscjaxplggxhhgoxzcxpdmmhldgtybysjmxhmrzplxjzckzxshflqxccdhxezfchzccdytcjyxqhlxdhypjqxnlsyydzozjnhxqezysjyayxkypdghddxsppyzndlthrhxydpcjjhtcxmctlhbynyhmhzllhnxmylllmdcppxhmxdkycyrdltxjchhznxclcclylnzsxzjzzlnnllwhyqsnjhxynttdkyjpychhyegkcttwlgqrlggtgtygyhpyhylqyqgcwyqkpyyyttttlhyhlltyttsplkyzwgtwgpydqqzzdqxskcqnmjjzzbxyqmjrtfbbtkhzkbjdjjkdjjtlbwfzpbtkqtztgpdgntpjyfalqmkgxbdclzfhzclllladpmxdjhlcclgyhdzfgyddgcyyfgydxkssebdhykdkdkhnaxxybfbyyhxcqgabfqyjjdmljcsjzllbchbsxgjyndybyqspqwjlzktddtaccbkzdyzypjzqsjnkktknjdjgyepgtlfyqkasdntcyhblgdzhbbydmjregkzyheyybjmcdtyfzjjhgcjplxhldwxjjkytcyksssmtwcttqzlzbszdtwzxgzagyktywxlhlcpbclloqmmzsslcmbjcszzkydczxgqjdsmcytzqqlwzqzxssbpkdfqmddzdsddtdmfhtdyzjaqjqkypbdjyyxtljhdrqxxxhaydhrjlklytwhllrllrcxylbwsrszzsymkzzhhkyhxksmzsyzgcjfbzbsqlfcxxxnxkxwymsddyqwggqmmyhcdzttfgyyhgstttybykjdhkyjbelhdypjqnfxfdqkzhqkzbyjtzbxhfdxbdaswhawajldyjsfhbldnndnqjtjnchxfjsrfwhzfmdrfjyhwzpdjkzyjymfcyznynxfbytfyfwygdbnzzzdnytxzemmqbsqehxfzmbmflzzsrsymjgsxwzjsprydjsjgxhjjgljjynzjjxhgjkymlpeyycsysgqzswhwlyrjlpxslcxmfsmwkcctnxnynpnjszhdzeptxmwywayysywlxjqzqxzdclaeelmcpjpclwbxsqhfwrtffjtnqjhjqdxhwlbyzcfjlalkyyjldxhhycstdywnrjtxywdrmdrqhwqcmfjdyzmhmayxjwmyzqsxtlmrspwwchajbxtgcypxyyrrclmpamgkqjszyjrmyjsnxtplnbappypylxmyzkynldgyjzczhnlmzhhanqmpgwqtzmxxmllhgdzxyhxkrxycjmffxyhjfsbssqlhxndycannmtcjcyprrnytyqnyymbmsxndlylysljnlxyshqmllyzlzjjjkymzcsfbzxxmstbjgnxyzhlsnmcqscyznfzlxbrnnnylmnrtgzqysatswryhyjzmzdhzgzdwybsscskxsyhytsxgcqgxzzbhyxjscrhmkkbsczjyjymkqhzjfnbhmqhysnjnzybknqmcjgqhwlsnzswxkhljhyybqcbfcdsxdldspfzfskjjzwzxsddxjseeegjscssmgclxxkwwyllymwwwgydkzjgggtggsycknjwnjpcxbjjtqtjwdsspjxzxnzxwmelptfsxtllxcljxjjljsxctnswxlehhlyqrwhsycsqrybyaywjejqfwqcqqcjqgxaldbzzyjgkgxpltqyfxjltpadkyqhpmatlcpdhkxmtxybhblefxdleegqdymsawhzmljtwyqxlyjzljeeyxbqqffnlyxrdsctgjgxywlkllxqkcctlhjlqmkkzgcyygllljdzgydhzwxpysjbzkdzgyzzhywyfqytyzszyezklymhjjhtsmqwyzlkyywzcsrkqyqltdxwcdrjklwsqzwbdcqyncjsrszjlkcdcdtlzzzacqqczddxyplxcbqjylzllljddzjgyjyjsyxnyyynxjxkxdazwyrdljyyyrjlglldrxjcykywnqcclddnyyykyckczhjxcclgzqjgjwppcqqjysbzzxyjxjbxjfzbsbdsfnsfpzxhdwztdmpptblzzbzdmyypqjrsdzsqzsqxbdgcpzswdwcsqzgmdhzxmwwfybpdgphtmjthzsmmbgzmbzjcfzhfcbbzmqcfmbcmcjxlgpnjbbxgyhyyjgptzgzmqbqdcgybjxlwzkydpdymgcftpfxyztzxdzxtgkmtybbclbjaskytssqyymscxfjewlsllszbqjjjaklyldlycctsxmcwfgkkbqxlllljyxtyltyxytdpjhnhgnkbyqnfjyyzbyyessessgdyhfhwtcjbsdzjtfdmxhcnjzymqwsrxjdzjqpdqbbsdjggfbkjbxdgjhmgwjjjgdllthzhhyyyyyysxwtyyyccbdbpypzyccztjpzywcbdlfwzcwjdxxhyhlhwczxjtczlcdpxdjczczlyxjjsjbhfxwpywxzptdzzbdccjhjhmlxbqxxbylrddgjrrctttgqsczwmxfytmwzcwjwxjywcskybzqccttqnhxnkxxkhkfhtswoccjybcmpzzyjbnnzpbthhjdlscddytyfjpxyngfxbyqxcbhxcbsxtyzdmzysnxsxlhkmzxlthdhkghxjsshqyhhcjyxglhzxcsnhekdtgqxqypkdhextykcnymyyypkqyytjxzlthhqtbyqhxbmyhsqckwwyllhcyylnneqxqwmcfbdccmljggxdqktlxkgnqcdgzjwyjjlyhhqtttnwchhxcxwheszjydjccdbqcdgdnyxzdhcqrxcbmztqcbxwgqwyybxhmbymykdyecmqkyaqyngyzslfykkqgyssqyshjgjcnxkzycxsbkyxhyylstycxqthysmgscpmmgcccccmtztasmgqzjhklosqylswtmqsyqkdzljqqyplcycztcqqpbbqjzclpkhqcyyxxdtdddsjcxffllchqxmjlwcjcxtspycxndtjshjwxdqqjckxyamylsjhmlalykxcyydmamdqmlmcznnyybzkkyflmchcmlhxrcjjhsylnmtjggzgywjxsrxcwjgjqhqzdqjdzjjzkjkgdzqgjjyjylhzxxcdqhhhestmhlfsbdjsyyshfyssczqlpbdrfrztzdkykhsctgkwdqzrkmsynbcrxqbjyfaxpzzedzcjykbcjwhyjbqdzywnyszptdkzpfpbaztklqyhbbzpnbptyzzybhnydcpjmmcycqmcjfzzdcmnlfpbplngqjtbttajzpzbbdnjkljqylnbzqhksjznggqsczkyxchpzsnbcgzkddzqanzgjkdntlzldwjljzlywtxndjzjhxyatncbgtzcsskmnjpjytsrwxcfjwjjtkhtzplbhsnjzsyjbwbzyzlstlsbjhdwwqpslmmfbjdwajyzccjtbnnrzwqxcdslqgdsdpdzhjtqqpsqlyyjzlgyhyzlctcbjtktyczjtqkbpjlgmjzdmcsgpynjzjjyyknhrpwszxmtncszzyxybyhyzaxywkcjtllckjjtjhgcxdxyqyczbywblwqcglzgjgqrqcczssbcrbcskydznljsqgxssjmecnstztpbdlthzwhqwqtzexnqczgweskssbybstscsjccgbfsdqszlccglllzghzcthcnmjgyzaznmckcstjmmzckbjygqljyjppldxrgzyxccsnhshgdznlzhzjjcddcbcjflbfqbczzwpqdnhxljcthqwjgylnlszzpcjdscqqhjqkdxkpbajyemsmjtzdxlcjyryynwjbngzzkmjxltbsllrtpylcsznxjhllhyllqqzqlxymrcwcxsljmczltzldwdjjllnzggqxppskygyggbfzpdkmwghcxmcgdxjmcjsdycabxjdlnbcddygskydjtxdjjyxmsaqazdzfslqxyjsjzylblxxwxqqzbjzlfbblylwdsljhxjyzjwtdjcyfqzqzzdcsxzzqlzcdzfchyspympqzmlpplffxjjnzzylsjyyqzfpfzksywjjjhrdjzzxtxxglghtdxcskyswmmtcwybazbjkshfhgcxmhfqhyxxyzftsjyzbxyxpzlchmzmbxhzzssyfdmncwdabazlxktcshhxkxjjzjsthygxsxyyhhhjwxkzxcsbzzwwhhcwtzzzpjxsnxqqjgzyzawllcwxzfxgyxyhxmkyyswsqmnjnaycyspmjkgwcqhylajjmzxhmmcnzhbhxclxtjpltxyjhdyylttxfszhyxxsjbjyayrsmxyplckdlyhlxrlnllstyzyyqygyhhsccsmcctzcxhyqfpyyrpfflfqtntszllzmhwtcjqyzwtllmlmdwmbzssmzrbpdddlgjjbxccsrzqqygwcsxfwzlxccrbtdzmcyggdlqsgtjmwljmymmsyhfbjdgyxccpshxczcsbsjwjgjmpbwaffyfnxhydxzylremzgzcyhsszdlljcsqfzxxkptxzgxjjgbmyyysnbtylbnlhbfzdcyfbmgqrrmsszxysgtznnydzzcdgbjafjbdknzblcsszpsgzycjszlmlrzzbzzldlsllysxsqzqlyxzlsgkbrxbrbzcycxzjzeeyfgklzlyyhgysgzlfjhgtgwkraajyzkzqtsshjjxdzyz_yjlzyrzdqqhgjzxsszbtkjpbfrtjxllfqwjgslqtymblpzdxtzagbdhzzrbgjhwnjtjxlhscfsmwlldqysjtxkzscfwjlbxftzlljzllqblcqmqqcgcdfpbbhzczjlpyygjdtgwdcfczqyyyqysrclqzfklzzzgffsqnwglhjycjjczlqzzyjbjzzbpdccmhjgxdqdgdlzqmfgpsytsdyfwwdjzjysxyycjcyhzwpbyhxrylybhkjksfxtzjmmchhlltnyymsxxyzpdjjycdyzwmtjjkqyrhllqxpsgtlwycljscbxjyzfnmlrgjjtyzbsyzmsjyjhgfzqmsyxrszcwtlrtqzsstkxgqggsptgcdnjsgcqcqhmxggztqydjkzdlbzsxjlhyqgggthqscpyhjhhgnygkggcmjdzllcclxqsftgzslllmlcskctbljzzszmmnytpzsxqhjcjyqxyexzqzcpshkzzysxcdfgmwqrllqxrfztlysdctmjcsjjdhjnxtnrztzfqrhqgllgcxszsjdjljcytsjtlnyxhszxcgjzyqpylfhdjsbpcczgjjjqzjqdybssllcmyttmqtbhjqnnygkynqyqmzgcjkpdcgmyzhqllsllclmholzgdylfzsljcqzlylzcjeshnylljxgjxlyjyyyxnbcljsswcqqcjyllcldjyllzllbnylgqchxyyqoxccqkyjxxhyklksxaqqxcqkkkkcsgyxxyqxygwtjohthxpxxcsshcyeychzzcbwqbbwjqcscszsslzylgdesjzmmymcytsdsxxscjpqqsqylyfzychdjdzywcbtjsydjhcyddjlbdjjsodzyqysqkxxdhhgqjyohdyxwgmmmajdybbbppbcmhcpljzsmtxerxjmhqdstpjdcbssmsssthjtslmmtrcplzszmlqdsdmjmqpnqdxcfynbfsdqqyxhyaykqyddlqyyysszbydslntfjtzqbzmchdhczcwfdxtmqqsphqwwxsrgjcwtjtzzqmgwjjrjhtqjbbgwzfxjhnqfxxqywyyhyscdydhhqmnmdmmcpbszppzzglmzfollcfwhmmsjzttthlmyffytzzgzyskjjxqyjzqphmbzzlyghgfmshpcfzsnclpbqsnjszslxjfpmtyjygbxlldlxpzjypjyhhzcywhjylsjexfsqzywxkzjlladtmlymqjpwxxhxsktqjezrpxxzghmhwqpwqlyjjqjjzszcfhjlchhnxjlqwzjhbmzyxbdhhypylhlhlgfwlcfyytlhjjcjmscpxstkpnhjxsntyxxtestjctlsslstdlllwwyhdhrjzsfgxssyczykwhtdhwjslhtzdqdjzxxqggyltzphcsqfzlnjtclzpfstpdynylgmjllycqhynsbchylhqyqtmzybbywrfqykjsyslzdyjmpxyyssrhzjnyqtqdfzbwwdwwrxcwhgyhxmkmyyyhmsmzhngcepmlqqmtcwctmhmxjpjjhfxyyzsjchtybmstsyjdtjjqytlhynbyqzlcxcnzwsmylkfjxlwgbypjytysylymzcktdwlgsmzsylmpwlzwxwqzssaqsyxyrhssntsrapccpwcmgdhhxzdzxfjhgzttsbjhgyglzysmyclllybtyxhbbzjkssdmalhhycfygmqypjycqxjllljgclzgqlycjcctotyxmtmshllwcgfxymzmklpszzcxhhjyslctyjcyhxsgyxzkxlzwpyjpdhjwpjpwsqqxlxxdhmrslzcyzwstcxkystzshbsccstplwsscjchjlcgchssphylhfhhxjsxyllnylmzdhzxylsxlwzyhcldyahzcmddyspjtqjzlngjfsjshctsdszlblmssmnyymjqbjhrcwtyydchqljapzwbgqybkfcmjwlzllyylszydwhxpsbcmljpscgbhxlqhyrljxyswxhxzlldfhlslymjljyflyjycdrjlfsyzfsllcqyqfgjyhyszlylmstdjcyhbzllnwlxxygyyhbmgdhxxhhlzzjzxczzzcyqzfnjwpylcpkpykpmclqkdgxzggwqbdxzzkzfbxxlzxjtpjpttbytszzdwslchzhsltjxhqlhyxxxywzyswtmzkhlxzxzpyhgchkjfsyh_tjrlxfjxptztwhplyxfcrhxshxkjxxyhzjdxjwylhyhmjtbflkhtxcwhcfwjcfpqrxqxcyyyjygrpxgscsxngwchkzdxhflxxhjjbyzwtsxnncyjjymswzjqrmhxzwfqsylzjzgbhynslbgttcsebhxxwxyhhxyxnsqyxmlywrgyqlxbbcljsylpsytjzyhyzawlhorjmksczjxxxyxchcytryxqjddsjfslyltsffyxlmtyjmjjyyyxltzcsxqzlhzxlwyxzhdnlrxhxjcdyhlbrlmbrllaxksllljlyxxlycrylcjcgjcmtlzllcyzzpzpcyawhjjfybdyyzsepckzdqyqpbpcjpdcyzbdbbcyydycnnpjmtmlrmfmmgwygbsjgygsmdqqqztxmkqwgxllpjgzbqcdjjjfpkjkcxbljmswmdtqjxldlppbxcwkcqqbfqjczagzgmykbhyyhzykndkzmbpjyspxthlfpnyygxjdbkxnhhjhzjxstrstldxskzysybmxjlxyslbzyslhxjpfxbqnbylljqkygzmcyzzymccsldlhzgwfwyxzmwcxtynxjhbyymcysbmhysmydyshqyzchmjjmzcaahcbjbbhplxtylsxsdjgjdhkxxtxxnbhnmlngsltxmrhnlxqjxmzllyswqgdlbjhdcgjyqyymhwfwjybbbyjmjwjmdpwhxqldyapdfxxbcgjspckrssyzjmslbzzjfljjjlgxzgyxyxlszqyxbexyxhgcxbpldyhwecdwwcjmbtxchxyqxllxflyxlljlssfwdpzsmyjclmswtczbchqekcqbwlcgydblqppqzqfjqdjhymmcxtxdrmjwrhxcjzclqxdyynhyyhrslsrsywwzjymtltllgtqcjzyabsckzcjyccqljsqxalmzyyywlwdxzxqdllqshgpjfjljhjabcqzdjgthhsstcyjlbswzlxzxrwgldlzrlzqtgsllllzlymxqgdzhgbdbhzpbrlw_xqbpfdwo__whlypcbjcc_dmbzpbzz_cyqxldomzblzwpdwyygdstthcsqsccrsssyslfybfntyjszdfndpthtzzmbblxlcmyffgtjjqwftmdpjwdnlbzcmmctgbdzlqlpyfhsymjylsdchdzjwjcctljcldtljjcpddpjdsszynndbjlggjzxsxnlycybjjqxcbylzcfzppgkcxzdzfztjjfjsjxzbnzyjqttyjwhtyczhymdjxttmpxsflzcdwslshxybzgtfmlcjtacbbmgdewycyzcdszcyhflyctygwhkjyylsjcxgywjcbhlcsnddbtzbsclyzczzssqdllmqyyhfllqllxfdyhabxggnywyypllsdldllbjcyxjzmlhljdxyyqytdlllbbgbfdfbbbjzzmdpjhgclgmjjpgaehhbwcqxaxhhhzchxyphjaxhlphjpgpzjqcqzgjjzzgzdmqyybzzphyhybwhazyjhykfgdpfqsdlzmljxjpgalxzdaglmdgxmwzqytxdxxpfdmmssympfmdmmkxksyzyshdzkjsysmmzzzmsydnzzczxbmlstmddnmxckjmztyymzmzzmsshhdccjemxxkljstgwlsqlyjzllsjssdbpmhnlyjczyhmxxhgzcjmdhxtkgrmxfwmckmwkdcksxqmmmfzzydkmsclcmpcgmwrpxqpzdsslcxkyxtmlgjyahzjgzqmcsnxyhmmpmlkjxmhlmlgmxctkzmjjyszjsyszhsyjzjcdajzybsdqjzgwzkgxfkdmsdjlfmehkzqkjbeypzyszcdwyjffmzjykttdzzefmzlbnpplplpbpszalltylkckqzkgenqlhagyxydpxlhsxqqwqykxqclhyxxmlyccwlymqyskychlcjnszkpyzkcqzqljbdhdjhlasqlbydwqlwdnbqcryddztjybkbwszdxdtnpjdtctqdfxqqmgnseclstbhpwslctxxlpwydzklzygzcqapllkccylbqmqczqcljslqzdjxldthpzqdljjxzqdjyzhkzljcyqdyjppypeakjyrmpcbymcxkllzllfqpylllmbsglcysslrsysqtmxyxqqzbdzrysyztffmzzsmzqhzssccmlyxwtpzgxzjgzgsjsgkddhtqggzllbjdzlcbzhyxyzhzfywxyzymsdbzzyjgtsmtfxqyxjscdgslnmdlrytzlryylxqhtxsrtzcgyxbnqqzfhykmzjbzymkbpnlyzpblmcnqyzzzsjzhjctzhhyzzjrdyzhnfxglfxslkgjtctssyllgzrzbbjzzklpkbczyslxyxbjfpnjzzxcdwxzyjxzzdjjgggrsrjkmcmzjlsjywqshyhqjsxpjztzlsnshrnypjtwchklbsrzlcxwjqxqkysjycztlqzybbybwzjqdwgyzcytjcjxckcwdkkzxsgkdzywwyyjqyytcytdjlxwkczkklcclzcqqdzlqlcsfqchqhsfsmqzzllbjjzbsjhtsjdysjqjpdlzcdcwjkjzzlpycgmzwdjjbsjqzsyzyhhxcbbjydssddzncglqmbtsfcbfdzdlznfgfjgfsmptjqlmblgqcyyxbqkdxjqsrfkztjdhczklbsdzcfytplljgjhtxzcsszzxstcygkgckgyoqxjplzbbbgtgyjdgczqszlbjlsjfzgkqqjcgyczbzqtldxrjxbsxxpzxhyzyclwdsjjhxmfczpfzhqhqmqgkslyhtycgfrzgnqxclpdlbzcsczqlljblhbdcypczppdymtzsgyhckcpzjgslclnscdsldzxbmsdlddfjmkdjdhslzxlszqpqpgjllybdszgqlbzlslkyyhzttncjyqtzzfszqztlljtyyllqllqyzqlbdzlslyyzymdfszsnhlxznczqzbbwskrfbcyzmthblgjpmczzcstlxshtzcyzlzblfeqhlxflcjlyljqcbzlzjghsstbrmhxzhjzclxfnbgxgtqjcztmsfzkjmssnxljkbhszxntnlzdntlmsjxgzjyjczxyhyhwrwwqnztnfjscpzshzjfyrdjsfscjzbjfzqzchzlxfxsbzqlzsgyftzdcszxzjbqmszkjrhxjzcgbjkhchgtjkjqglxbxfgdrtylxjxgdtsjxhjzjjcmzlcqsbtxhqgxttxhxftsdkfjhzyjfjxrzcdlllcqsqqzqwqxswqtwgwbzcgcllqzbclmqqtzgzxzxljfrmyzflxysqxxjkxrmjdcdmmyxbsqbhgcmwfwtgmxlzbyytgzyccdxyzxswgxyjyznbgpzjcqsyxcxrtfycgrhztxszzthcbfclsyxzljqmzlmplmxzjssflbysmyqhxjsxrxsqzzzsslyflczjrcrxhhzxqydshxsjjhzcxjbdynsysxjbqlpxzqpymlxzkyxlxcjlcycrxzzlldlllsjyhzxhyjwkjrwyhcpsgnrzlfzwfzznsxgxflzsxzzzbfcsyjdbrjkrdhhgxjljjtgxjxxstjtjxlyxqfcsgswmsbctlqzzwlzzkxjmltmjyhsddbxgzhdlbmyjfrzfcgclyjbpmlysmsxlszjqqhjzfxgfqfqbpxzgyyqxgztcqwyltlgwwgwhllfsfgzjmgmgbgtjfsyzzgzyzaflsspmlbflcwbjzcljjmzlpjjlymqdmyyyfbgygqzglyzdxqyxrqqqhsxyyqqygjtyxfsfsllgnqcygycwfhcccfxbylypllzqxxxxxkqhhxshjdcfdsczjxcpzwhhhhhapylhalpqafyhxdyllkmzqgggddesrnndltzgchybpysqjjhclljtolnjpzljlhymheydydsqycddhgzpndzclzywllznteytgxlhslpjjbdgwxpcdntjcklkclwkllcasstknzdnqnttlyyzssysszzryljqkcgbhhcrxrzydgrgcwcgzhfffppjfzynakrgywyqpqxxfkjtszzxswzddfbbqtbgtzfznpzfpzxzpjszbmqhkcyxyldkljnypkyghgdcjxxeahpnzgctzcmxcxmmjxnkszqnmnlwbwwxjjyhclstmcsqdjcxxtpcnpdtnnpglllzcjlspblplkcdtnjnlyyrscffjfqwdpgzdwmnzcclodaxnssnyzrestyjwjyjdbcfxnmwttbqlwstszgybljpxglboclgpcbjftmxzljylzxcltpnclcgxtfzjshcrxsfyszdkntlbyjcyjllstgqcbxnwzxbxklylhzlqzlnzcqwgzlgzjncjgcmnzzgjdzxtzjxycyycxxjyyxjjxsssjstssttppghtcsxwzdcsyfptfbchfbblzjclzzdbxgcxlqpxkfzflsyltywbmnjhskbmddbcysccldxycddqlyjjhmqllcsgljjsyfpyyccyltjantjjpwycmmgqyysxdhqmzhszxbftwwzqswqrfkjlxjqqyfbrxjhhfwjgzyqacmyfrhcyybyqwlpexcczstyrltsdmqlykmbbgmyyjprknnbbsxyxbhyzdjdnghpmfsgbwfzmfjmmbcmzdcjjlcnyxyqgmlrygqccyhzlwjgcjcggmcjjfyzzjhycfrrcmtzqzxhfqgdjxccjeaqcrjthpljlszdjrbcqhjdzrhxlyxjsymhzydwldfryhbbydtssccwbxglpzmlzztqsscpjmmxjcsjytycghycjwsnsxlfemwjnmkllswtxhyyygcmmcwjdqdjzglljwjnkhpzggflccsczmcbltbhbqjxqdjpdjqtghglfqawbzyzjltstdhqhctcbchflqmpwdshyytqwcnztjtlbypbpdyyyxsqkxwyyflxxncwcxybmaelykkjmzzzbrxyaqjfljpfhhhytzzxrgqqmhspgdzjwbwpjhzjdyjcqwzkthxsqlzyymysdzgrxckkhjlwpysyscsyzlrmlqsyljxbcxtlhdqzpcycykpppnsxfyzjjrcemhszmsxlxglrwgcstlrsxbygbzgztcpldjlslylymdtmtcpalcxpqjcjwtcyyzlblxbzlqmyljpghdslssdmxmbdczsxwhamlczcpjmcnhjyjnsygchskqmzzqdllkablwjqsbmocdxjrrlyqchjmybyqlrhetfjzfrfksryxfjdwdsxxlwsqjyslyxwjhsnlxyaxhbhawhhjcxwmyljcsqlkydttxbzsxfdxgxsjhhsxxybssxdpwncmrptjzczenygcxqfjxkjbdmljcmqqxloxslyxxlylljdzbtymhbfsttqqwlhogyblscalzxqlhtwrrqhlstmypyxjjxmqsjpnbryxyjllyqylthylqyfmhkljdmllhfzwkzhljmlhljkljstlqxylmbhhlnlsxqchxcfxxlhyhjjgbyzzkbxscqdjqdsxjzsyhzhhmgsxcsymxfebcqwwrbpyyjqtyqcyjhqqzyhmwffhgzfrjfcdbxndqyzpcyhhjlfrzgppxzdbbgzqstlgdgylcqmgchhmfywlzyxkjlypqhsywmqqgqzmlzjnsqxjqsyjtcbehsxfssfxzwfllbcyyjdytdthwzsfjmqqyjlmqsxlldttkhhybfpwdyysqqrnqwlgwdebdwcyygcdlkjxtmxmyjsxhybrwfymwfrxyqmxysctzztfykmldhqdlwyqnlcryjblpsxcxywlsbrrjwxhqybhtydnhhgmmywytzcsqmtssccdalwztcpqpyjllqzyjswxwzzmmglmxclmxczmxmzsqtzppjqblpgxjzhfljjhycjsnxwcxsccdlxsyjdcqcxslqyclzxlzzxmxqrjmhrhzjphmfljlmlclqnldxzlllfypngjysxcqqdcmqjzzxhnpnxzmekmxxykyqlxsxtxjxyhwdcwdzhqyybgybcyscfgfsjnzdyzzjzxrzrqjjymcanhrjtldbpyzbstjhxxzypbdwfgzzrpymtngxzqbyxmbbfcckrjqjbjegrzgyclkxzdxkknsjkcljspgyyzlqqjybzssqlllkjfcbktylcccdblsppfylgydtzjyqggkqttfcxbdkdxxhybbfytyhbclpdytgdhryrnjsbtcsnyjqhklllzslydxxwbcjqsbxbfjzjcjdzfbxxbrmlazgcsnclbjdstblfrzdswsbxbcllxxlzdjzsjpylyxxyftfffbhjjjgbygjpmmmmsscljmtlyzjxswxtyledqpjmygqzjgdjlqjwjqllsdgjgygmscljjxdtygjqjqjcjzcjgdzdshqgsjggcjhqxsnjlzzbxhsgzxcxyljxyxyydfqqjhjfxdhctxjyrxysqtjxyefyyssyxjxncyzxfxcsyszxyyschshxzzzgzzzgfjdldylnpzgyjyzyyqzpbxqbdztzczyxxyhhscxshcggqhjhgxwsztmzmehyxgebtylzkkwytjzrclekestdbcykqqsayxcjxwwgsbhjszsdhcsjkqcxswxfctynydpzcczjqtzwjqdzzzqzljchlsbhpydxpsxshhezdxfptjqyzzxhyaxncfzyyhxgnqmywxtzsjpkhhgymxmxqcxtsbcqsjyxhtyylybcqlmmszmjzjllcogxzaajzyhjmchhcxzsxzdznleyjjzjbhzwzzsqtzpsxztdsxjjjznyazphhyysrnqdthzhayjyjhdzxzlswclybzyecwcycrylcxnhzydzydyjdfrjjhtrsqtxyxjrjhojynxelxsfsfjzghpzsxzszdzcqzbyyklsgsjhczshdgqgxyzgxchxzjwyqwgyhksseqzzndzfkwyssdclzstsymcdhjxxyweyxczaydmpxmdsxybsqmjmzjmtzqlpjyqzcgqhxjhhhxxhlhdldjqcldwbsxfzzyyschtytyjbhecxhjkgjfxbhyzjfxbwhbdzfyzbcapnpgnydmsxhkhhmamlnbyjtmpxyjmcthjbzyfcgtyhwphftgzzezsbzegpbmdskftycmhbllhgpzjxzjgzjyxzsbbqsczzlzccstpgxmjsftcczjzdjxcybzlfcjsyzfgszlybcwzzbyzdzypswyjgxzbdsysxlgzbzfygczxbzhzftpbgzgejbstgkdmfhyzzjhzllzzgjqzlsfdjsscbzgpdlfzfzszyzyzsygcxsntxchczxtzzljfzgqsqyxzjqccccdjcdxzjyqjccgxztdlgscxzsyjjqtcclqdqztqchqqjztezzzpbkkdjfcjfztybqyqttynlmbdktjcpqzjdzfpjsbnjlgyjdxjdzqkzgqkxclpzjtcjdqbxdjjjstcjnxbxcmslyjcqmtjqwwcjjnjnlllhjcwqtbzqyczczpzzdzyddcyzdzccjgtjfzdprntctjdcqtqndtjnplzbcllctdsxkjzqdpzlbznbtjdcxfczdbccjjltqjpldcgzdbbzjcqdcjwynllzlzccdwllxwzlxrsntqjccxkjlsgdfqtddglrlajjtklymkqlldzytdyycygjwyxdxfrskstcdenqmrkqzhhqkdldazfkypbggpzrebzzykyzspegjjglkqzzzslysywyzwfqznlzzlzhwcgkypqgnpgblplrrjyxcccgyhsfzfwbzywtgzxyljczwhxzjzblfflgskhyjzeyjhlpllllcygxdrzelrhgklzzyhzlyqszzjzqljzflnbhgwlczcfjwspyxzlzlxgccpzbllcxbbbbxbbcbbcrnncccyrbbsyldcgqyyqxygmqzwtzydyjhyfwdehzdjywlccntzyjjcdedpzdztstqjhdymbjnyjzlxtsstphndjxxbyxqtzqddtjtdyztgwscszqflshlglbcjbhdlyzjyckwtydylbnydsdsycctyszyyebgexhqddwnygyclxtdcystqmygzasccszzddlcclzrqxyyeljsbymxshztembbllyyllytdqyshymrqxkfkbfxnxsbychxbwjyhtqbpbsbwdzylkgzskyghqzjhhxjxgnljkzlyycdxlfwfghljgjybxblybxqpqgztzplncybxdjyqydymrbesjyyhkxxstmxrczzywxyhybmcflyzhqyzmqxdbxbzwzmslpdmyckfmzklzcyjyczlhxfzlydqzpzygyjyzmzxdzfyfyttqtzhgspczmlccytzxjcytjmkslpzhysnwllytpzctzzcktxdhxxtqcypksmqccyyazhtjpcylzlyjbjxtfnyljyynrxcylmmnxjsmybcsysslzylxjjgyldzdpqbfzzblfndsqkczfhhhgqmrdsxycstxnqqjpyjbfcxdyqfbnxejdgyqbsrcnfyyqpghyjdyzxgrhtkyleqdzntsmgklbsgbpyszbytjzsszjcssxzbhbscsbzczptqfzmqflypybbjgszmxxdjmthyskkbjtxhjcegbsmjyjzcxtmljyxrzzqscxxqptzxmkyxxxjcljprmyygadyskqlsadhrskqxzxztcghztlmlwxybwsycdbhjhcfcwzsxhytkzlxqshlyczjxemplprcgltbzztlzjcyjgdtclglpllqpjmzpapxyzlaktkdnczzbnzctdqqzjyjgmctxltgcszlmlhbglkfwnwzhdxphlfmkydlgxdtwzfrjejctzhydxykshwfzcqshktmqqhtchymjdjskhxzjzbzzxympajqmsdbxlsklyynwrtsqlscbpdbsgzwyhtlkssswhzzlyytnxjgmjszsxfwnlsoztxgxlsammlbwldszylakqcqctmycfjbslxclzjclxxksbzqclhjphqplsxsckslnhpsfqqytxjjzlqldxzjjzdyydjnzptfcdskjfsljhylzqjzlbthydgdjfdbyazxdzhzjnhhqbyknxjjqczmlljzkspldsclbblxklelxjlbjycxjxgcnlcqplzlznjtzljgyzdzpltqcssfdmnycxgbtjdcznbgbqyqjwgkfhdnbyqzqgbkpbbyzmtjdytblsqmbsxtbnpdxklemyycjynzdtldykzzxtdxhqshdgmzsjycctayrzlpwltlkxslzcggexclfxlkjrtlqjaqzncmbqdkkcxglczjzxjhptdjjmzqykqsecqzdshhadmlzfmmzbgntjnnlgbyjbrbtmlbyjdzxlcjlpldlpcqdhlhzlycblcxzcjadqlmzmmsshmybhbskkbhrsxxjmxsdznzpxlbbragggfchgmsklltsjyycqlcskywyehywhbhqywbawykqldqftntkhqcgdqktgpkxhcpdhtwtmssyhbwcrwxhjmkmzngwtmlkfghkjyldyycxwhyyclqhkqhttqkhffldxqwgzyydesbpkyrzpjfyyzjceqdzzdlattpbfjllcxdlmjsdxegygsjqxcfbxsszpdyzcxdnyxpfzydlyjccpltxlsxyzyrxcyysdylwwndsahjsygyhgywwaxtjzdaxysrltdjssaxfnejdxyzhlxlllzhzsjnyqyqqxyjghzgjcyjchzlycdshwsgczyjxcllnxzjjyyxnfsmwfpylcyllabwddhwdxjmcxztzpmlqzhsfhzynztlldywlslxhymmylmbwwkyxyadtxylldjpybpwfxjmmmllhafdllaflbhhhbqqjtzjcqjjdjtffkmmmbythygdcqrddwrqjxnbysnmzdbyytbjhpybygtjxaahgqdqtmystqxkbtsbkjlxrbeqqhqmjjbdjwtgtbxpgbktlgqxjjjcdhxqdwjlwrfmqgwqhckryswgbtgygbwsdwdwrfhwytjjxxxjyzyslphyypayxhydqkxshxyxeskqhywbdddpplcjlhqeewxksyyhdyplfjthkjltcyyhhjttpltzzcdlthqkcxqysteeywkyzyxxyysddjkllpwmcyhqgxyhcrmbxpllnqydqhxsxxwgdqbshyllpjjjthyjkyphthyyktyezyenmdshlcrpqfbgfxzbsbtlgxsjbswyysksflxlpplbbblbsfxfyzbsjssylpbbffffsscjdstzsxtryjcyffsytyzbjtbctsbsdhrtjjbytcxyjeylxcbnebjdsysyhgsjzbxbytfzwgenyhhthjhatfwgcstbgxklstywmtmbyxjskzscdyjrcytwxzfhmymcxlznsdjtxtxrycfyjsbsdyerxhljxbbdeynjghxgckgscymblxjmsznskgxfbnbbthfjaafxyxfpxmyfhdtzcxzzpxrsywzdlybbjtyqwqjpzypzjznjpzjlztfysbttslmptzrtdxqsjehbzylzdhljsqmlhtxtjecxalzzspktlzkqqyfsygywpcpqfhqhytqxzkrsgtgsqczlptxcdyyzssqzslxlzmacbcqbzyxhbsxlzdltcdjtylzjyytpzylltxjsjxhlbmytxcqrblzssfjzztnjydxmyjhlhpblcyxqjqqkzzscpzkswalqsblcczjsxgwwwygyatjbbctdkhqhkgtgpbkqyslbxbbckbmllxdzstbklggqkqlsbkkdfxrmdkbftpzfrtbbmferqgxkjpzsstlbzdpszqzsjthljqlzbpmsmmsxlqqnhknblrddnhxdhddjcyygyfqgzlgsygmjqgkhbpmxyxlytqwlwgcpbmjxcyzydrjbhtdjxeeshtmjsbyplwhlzffnypmhxqhpltbqpfbcwjdbygpnxtbfzjgsddtjshxeawzzyllttybwjkgxghlfkxdjtmszsqynzggswqsphtlsskmclzxyszqzxncjdqgzdlfnykljcjllzlmzznhydsshthxzlzzbbhqzwwycrdhlyqqjbeyfsgxthsrxwqhwfslmssgzttyeyqqwrslalhmjtqjsmxqbjjzjxzyzkxbyqxbjxshzssfglxmxzxfghkzszggylclsarjxhslllmzxelglxydjytlfbhbpnlyzfbbhptgjkwetzhkjjxzxxglljlstgshjjyqlqzfkcgnndjsszfdbctwwseqfhqjbsaqtgypjlbxbmmywxgslzhglzgnyfljbyfdjfrgsfmbyzhqfbwjsyfyjjphzbyyzffwodgrlmftmlbzgycqxcdjygzyyyytytydwegazyhxjlzythlrmgrjxzclhneljjthtbwjybjjbxjjtjteekhwsljplpsfazpqqbdlqjjtyyqlyzkdksqjyyjzldqcgjjyzjsycmraqthtejmfctyhypkmhycwjdcfhyyxwshctxrljgjshccyyyjltkttytmxgtcjtzayyoczlylbszywjytsjyhbyshfjlygjxxtmzyyltxxypslxyjzyzyypnhmymdyylblhlsyygqllnjjymsoycbzgdlyxylcqyxtszegxhzglhwbljgeyxtwqmakbpqcgyshhegqcmwyywljyjhyyzlljjylhzyhmgsljljxcjjyclycjpcpzjzjmmylcjlnqljjjlxxjmlszljqlycmmhcfmmfpqqmfxlqmcffqmmmmhmznfhhjgtthhkhslnchhyqdxtmmqdcydyxyqmyqylddcyyydazdcymzydlzfffmmycqcwzzmabtbyctdmndzggdftypcgqyttssffwbdtzqssystwjjhjytsxxylbyqhwwhxezxwznnqzjzjjqjccchyyxbzxccyjtllcqxknjycyycynzzqyyoewyczdcjycchyjlbtzyycqwlpgpyllgkdldlgkgqbgychjxy____z_w___z____s_____l_______sl__z____lgtm____gd_____________________atn__hbltdzlatmmbj_lx';
var library=[],byName=Object.create(null),suggestions=[],batch=0,indexRun=0,timer;
function plain(s){return String(s||'').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'');}
function initials(s){
  return plain(s).replace(/[\u4e00-\u9fff]/g,function(c){return han.charAt(c.charCodeAt(0)-19968);});
}
var actorMode=false,people=[],personMap=Object.create(null),credits=Object.create(null),actorToken=0;
function person(name,aliases,films){
  if(typeof name!=='string')return;
  name=name.trim().slice(0,60);
  var key=plain(name);
  if(!key||key.length<2||/^(未知|不详|暂无|佚名|演员|暂无资料|null|unknown|none)$/.test(key))return;
  if(personMap[key])return personMap[key];
  if(people.length>=3500)return;
  var names=[name].concat(aliases||[]),keys=[];
  names.forEach(function(a){
    var simple=plain(a),abbr=initials(a);
    if(!simple)return;
    keys.push(simple,abbr);
    if(/^[a-z]/i.test(a))keys.push(a.toLowerCase().split(/[ .-]+/).map(function(w){return w.charAt(0);}).join(''));
    if(/^[沈曾单解区乐]/.test(a))keys.push(({沈:'s',曾:'z',单:'s',解:'x',区:'o',乐:'y'})[a[0]]+abbr.slice(1));
  });
  var p={name:name,keys:keys,order:people.length,names:names,films:films||[]};
  people.push(p);names.forEach(function(a){personMap[plain(a)]=p;});return p;
}
// Shortcuts only. Actual source results require a matching cast credit.
function seedPeople(){
  var rows=[
    '刘德华/Andy Lau/刘徳华/劉德華/Liu Dehua|无间道|天下无贼|暗战|桃姐|拆弹专家|流浪地球2|天若有情',
    '周星驰/Stephen Chow/周星馳/Zhou Xingchi|功夫|少林足球|喜剧之王|大话西游|唐伯虎点秋香|逃学威龙',
    '成龙/Jackie Chan/成龍/Cheng Long|警察故事|尖峰时刻|醉拳|我是谁|十二生肖',
    '周润发/Chow Yun Fat/周潤發|英雄本色|赌神|卧虎藏龙|让子弹飞',
    '梁朝伟/Tony Leung/梁朝偉|无间道|花样年华|重庆森林|一代宗师',
    '张国荣/Leslie Cheung/張國榮|霸王别姬|阿飞正传|倩女幽魂|英雄本色',
    '张曼玉/Maggie Cheung/張曼玉|花样年华|甜蜜蜜|青蛇',
    '张学友/Jacky Cheung/張學友|旺角卡门|东成西就',
    '古天乐/Louis Koo/古天樂|寻秦记|明日战记|扫毒',
    '刘青云/Sean Lau/劉青雲|神探|暗战|窃听风云',
    '李连杰/Jet Li/李連杰|英雄|黄飞鸿|精武英雄|霍元甲',
    '甄子丹/Donnie Yen|叶问|导火线|杀破狼',
    '林正英/Lam Ching Ying|僵尸先生|一眉道人',
    '周杰伦/Jay Chou/周杰倫|不能说的秘密|头文字D',
    '王祖贤/Joey Wong/王祖賢|倩女幽魂|青蛇',
    '舒淇/Shu Qi|非诚勿扰|刺客聂隐娘',
    '吴京/Wu Jing/吳京|战狼2|流浪地球|长津湖',
    '沈腾/Shen Teng/沈騰|西虹市首富|夏洛特烦恼|飞驰人生|独行月球',
    '马丽/Ma Li/馬麗|夏洛特烦恼|独行月球|第二十条',
    '贾玲/Jia Ling|你好，李焕英|热辣滚烫',
    '黄渤/Huang Bo/黃渤|疯狂的石头|一出好戏|心花路放',
    '徐峥/Xu Zheng|我不是药神|人在囧途|泰囧',
    '王宝强/Wang Baoqiang|唐人街探案|士兵突击|八角笼中',
    '张译/Zhang Yi|狂飙|万里归途|悬崖之上',
    '张颂文|狂飙|隐秘的角落','雷佳音|人世间|长安十二时辰','胡歌/Hu Ge|琅琊榜|繁花|伪装者',
    '靳东|伪装者|我的前半生','张若昀|庆余年|雪中悍刀行','陈道明|庆余年|康熙王朝','陈宝国|大明王朝1566|大宅门',
    '姜文|让子弹飞|鬼子来了','葛优|活着|非诚勿扰','陈坤|金粉世家|画皮','孙红雷|潜伏|扫黑风暴',
    '刘亦菲/Crystal Liu/Liu Yifei|去有风的地方|梦华录|神雕侠侣|玫瑰的故事',
    '赵丽颖/Zhao Liying|知否知否应是绿肥红瘦|风吹半夏|花千骨','杨幂/Yang Mi|三生三世十里桃花|宫',
    '杨紫/Yang Zi|长相思|家有儿女','迪丽热巴/Dilraba|你是我的荣耀|长歌行','孙俪|甄嬛传|芈月传',
    '周迅|如懿传|画皮','巩俐/Gong Li|活着|红高粱','章子怡/Zhang Ziyi|卧虎藏龙|一代宗师',
    '肖战/Xiao Zhan|陈情令|梦中的那片海','王一博/Wang Yibo|陈情令|无名','易烊千玺/Jackson Yee|少年的你|长津湖',
    '汤姆·克鲁斯/Tom Cruise/汤姆克鲁斯/阿汤哥|碟中谍|壮志凌云|明日边缘',
    '汤姆·汉克斯/Tom Hanks|阿甘正传|荒岛余生|拯救大兵瑞恩',
    '莱昂纳多·迪卡普里奥/Leonardo DiCaprio/小李子|泰坦尼克号|盗梦空间|荒野猎人',
    '布拉德·皮特/Brad Pitt|搏击俱乐部|七宗罪|特洛伊',
    '基努·里维斯/Keanu Reeves|黑客帝国|疾速追杀|生死时速',
    '克里斯蒂安·贝尔/Christian Bale|蝙蝠侠：黑暗骑士|极速车王',
    '罗伯特·帕丁森/Robert Pattinson|新蝙蝠侠|信条',
    '小罗伯特·唐尼/Robert Downey Jr|钢铁侠|复仇者联盟',
    '斯嘉丽·约翰逊/Scarlett Johansson|黑寡妇|超体|复仇者联盟',
    '杰森·斯坦森/Jason Statham|非常人贩|巨齿鲨|养蜂人',
    '阿诺·施瓦辛格/Arnold Schwarzenegger|终结者|真实的谎言',
    '安妮·海瑟薇/Anne Hathaway|星际穿越|穿普拉达的女王',
    '马特·达蒙/Matt Damon|火星救援|谍影重重','威尔·史密斯/Will Smith|当幸福来敲门|黑衣人'
  ];
  rows.forEach(function(row){var a=row.split('|'),names=a.shift().split('/');person(names.shift(),names,a);});
}
function castOf(row){
  return String(row.cast||'').split(/[,，、;；/|\n]+/).map(function(n){return n.trim();}).filter(Boolean).slice(0,25);
}
function credit(row){
  if(!row.cast||!row.name||!row.vodId)return;
  castOf(row).forEach(function(n){
    var p=person(n);if(!p)return;
    var k=plain(p.name),a=credits[k]||(credits[k]=[]);
    if(a.length<150&&!a.some(function(x){return x.sourceUrl===row.sourceUrl&&x.vodId===row.vodId;}))a.push(row);
  });
}
function changeMode(actor){
  actorMode=actor;
  el('byActor').className=actor?'primary':'';
  el('byTitle').className=actor?'':'primary';
  el('kw').placeholder=actor?'演员 · ldh / Jackie / zxc':'片名 · lldq / bat';
  el('kw').setAttribute('aria-label',actor?'演员姓名':'影片名称');
  el('kw').value='';suggest();el('kw').focus();
}
el('byTitle').onclick=function(){changeMode(false);};
el('byActor').onclick=function(){changeMode(true);};

function remember(name,aliases){
  if(typeof name!=='string')return;
  name=name.trim().slice(0,100);
  if(!name)return;
  var key=plain(name),entry=byName[key];
  if(!entry){
    if(library.length>=3000)return;
    entry={name:name,keys:[],order:library.length};byName[key]=entry;library.push(entry);
  }
  function include(k){if(k&&entry.keys.indexOf(k)<0)entry.keys.push(k);}
  function add(s){
    if(typeof s!=='string')return;
    s=s.slice(0,100);include(plain(s));include(initials(s));
    if(/长|重|传|乐|行|还|朝|沈/.test(s)){
      include(initials(s.replace(/长安|长城|长津|长相|长歌|长夜|长月|长风|长江|长空|长恨|长征|长生|长白|长路|长春|长久|长日|长腿|长发|漫长/g,function(t){return t.replace('长','c');})
        .replace(/重庆|重启|重生|重返|重案|重来|重逢|重新|重复|重回|重塑/g,function(t){return 'c'+t.slice(1);})
        .replace(/传$/,'z').replace(/音乐/g,'yy').replace(/银行/g,'yh').replace(/还珠/g,'hz').replace(/沈/g,'s')));
    }
  }
  add(name);(aliases||[]).forEach(add);
}
// Persist only public title metadata, never search text, stream URLs or credentials.
var recent=[],persistTimer;
function readTitles(){
  try{
    if(recent.length)return;
    var data=JSON.parse(localStorage.getItem('lg.titles.v1')||'[]');
    if(Array.isArray(data))data.slice(-1000).forEach(function(r){
      if(r&&typeof r[0]==='string'&&Array.isArray(r[1])){recent.push(r);remember(r[0],r[1]);}
    });
  }catch(ignore){}
}
function learn(rows){
  rows.forEach(function(r){
    credit(r);
    var name=r.title||r.name;
    if(typeof name!=='string'||!name)return;
    var aliases=Array.isArray(r.aliases)?r.aliases:[];
    remember(name,aliases);
    if(recent.some(function(old){return old[0]===name;}))return;
    recent.push([name.slice(0,100),aliases.slice(0,6)]);
  });
  if(recent.length>1000)recent=recent.slice(-1000);
  if(typeof setTimeout==='function'){
    clearTimeout(persistTimer);
    persistTimer=setTimeout(function(){try{localStorage.setItem('lg.titles.v1',JSON.stringify(recent));}catch(ignore){}},800);
  }
}
function seed(){
  (picks.movie+'|'+picks.tv+'|大明王朝1566|长相思|长月烬明|长津湖|长安十二时辰|长安的荔枝|重庆森林|重庆谈判|流浪地球2|哪吒之魔童闹海|我和我的祖国|红海行动|战狼2|唐人街探案|唐朝诡事录|雪中悍刀行|射雕英雄传|神雕侠侣|倚天屠龙记|天龙八部|笑傲江湖|如懿传|还珠格格|大奉打更人|白夜追凶|扫黑风暴|人民的名义|潜伏|亮剑|都挺好|小欢喜|沉默的真相|剑来|凡人修仙传|斗罗大陆|鬼吹灯|盗墓笔记|仙剑奇侠传|红楼梦|三国演义|水浒传|无间道|大话西游之大圣娶亲|一代宗师|喜剧之王|少林足球|霸王别姬|活着|我不是潘金莲|你好李焕英|大鱼海棠').split('|').forEach(function(n){remember(n);});
  ('蝙蝠侠:batman|新蝙蝠侠:the batman|蝙蝠侠：黑暗骑士:batman the dark knight:the dark knight|蝙蝠侠：侠影之谜:batman begins|蝙蝠侠：黑暗骑士崛起:the dark knight rises|蝙蝠侠大战超人:batman v superman|超人:superman|蜘蛛侠:spider man|钢铁侠:iron man|复仇者联盟:avengers:the avengers|美国队长:captain america|银河护卫队:guardians of the galaxy|雷神:thor|死侍:deadpool|小丑:joker|正义联盟:justice league|海王:aquaman|阿凡达:avatar|泰坦尼克号:titanic|哈利波特:harry potter|指环王:lord of the rings|霍比特人:hobbit|星球大战:star wars|星际穿越:interstellar|盗梦空间:inception|沙丘:dune|奥本海默:oppenheimer|黑客帝国:matrix|终结者:terminator|异形:alien|碟中谍:mission impossible|疾速追杀:john wick|速度与激情:fast and furious|变形金刚:transformers|侏罗纪公园:jurassic park|侏罗纪世界:jurassic world|肖申克的救赎:shawshank redemption|阿甘正传:forrest gump|疯狂动物城:zootopia|冰雪奇缘:frozen|寻梦环游记:coco|狮子王:lion king|怪奇物语:stranger things|绝命毒师:breaking bad|风骚律师:better call saul|老友记:friends|权力的游戏:game of thrones:got|生活大爆炸:big bang theory|神探夏洛克:sherlock|流浪地球:the wandering earth|甄嬛传:zhz|漫长的季节:mcdjj|三体:3 body problem|庆余年:joy of life|海贼王:one piece|名侦探柯南:detective conan|灌篮高手:slam dunk|火影忍者:naruto').split('|').forEach(function(line){
    var a=line.split(':');remember(a.shift(),a);
  });
}
// Bounded edit distance to a substring; swapped neighbours count as one typo.
function distance(q,s,max){
  if(s.length+max<q.length)return 99;
  var prev=[],older=[],row=[],i,j,min=99;
  for(j=0;j<=s.length;j++)prev[j]=0;
  for(i=1;i<=q.length;i++){
    row[0]=i;min=i;
    for(j=1;j<=s.length;j++){
      var cost=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+(q[i-1]===s[j-1]?0:1));
      if(i>1&&j>1&&q[i-1]===s[j-2]&&q[i-2]===s[j-1])cost=Math.min(cost,older[j-2]+1);
      row[j]=cost;min=Math.min(min,cost);
    }
    if(min>max)return 99;
    var tmp=older;older=prev;prev=row;row=tmp;
  }
  return min;
}
function matches(raw){
  var q=plain(raw),hits=[],limit=q.length>=7?2:q.length>=3?1:0;
  if(!q)return [];
  (actorMode?people:library).forEach(function(entry){
    var score=Infinity;
    entry.keys.forEach(function(k){
      var pos=k.indexOf(q),n=Infinity;
      if(k===q)n=0;
      else if(pos===0)n=10;
      else if(pos>0)n=20;
      else if(limit&&q.length<=26&&score>=30){
        var d=distance(q,k,limit);
        if(d<=limit)n=30+10*d+(q[0]===k[0]?0:2);
      }
      score=Math.min(score,n+Math.min(9,Math.abs(k.length-q.length)/10));
    });
    if(score<Infinity)hits.push({score:score,entry:entry});
  });
  hits.sort(function(a,b){return a.score-b.score||a.entry.order-b.entry.order;});
  return hits.slice(0,9);
}
function suggest(){
  var raw=el('kw').value.trim(),box=el('suggest');
  box.textContent='';suggestions=matches(raw);
  el('guide').textContent=raw?(suggestions.length?'按 ↓ 选片，确认搜索 · 也可按原文搜索':'暂未匹配，可扩充片库或按原文搜索'):'输入拼音首字母或英文片段，如 lldq、bat';
  if(actorMode)el('guide').textContent=raw?(suggestions.length?'按 ↓ 选演员，确认查作品':'未匹配演员，可按原文搜或扩充片库'):'演员首字母或英文名 · ldh 刘德华 / zxc 周星驰 / jackie 成龙';
  suggestions.forEach(function(hit){
    var n=hit.entry.name;
    var b=button('suggest',n,function(){choose(n);});
    b.type='button';
  });
  el('extend').textContent='扩充片库 · '+library.length;
  el('extend').hidden=!sources.length||library.length>=3000;
}
function choose(n){
  clearTimeout(timer);chosen=null;el('kw').value=n;el('search').hidden=true;if(actorMode)searchActor(n);else searchTitle(n);
}
function extend(){
  if(!sources.length||library.length>=3000)return;
  var run=++indexRun,src=sources[batch%sources.length],page=1+Math.floor(batch/sources.length);
  batch++;el('extend').textContent='正在载入…';
  request('@catalog',{source:src,page:page},function(a){
    if(run!==indexRun)return;
    learn(a.items||[]);
    if(el('search').hidden)return;
    if(document.activeElement===el('kw')||document.activeElement===el('extend'))suggest();
    else el('extend').textContent='扩充片库 · '+library.length;
  },function(){if(run===indexRun)el('extend').textContent='未能加载 · 再试';});
}
el('extend').onclick=extend;
el('kw').oninput=function(){clearTimeout(timer);timer=setTimeout(suggest,110);};
el('literal').onclick=function(){var q=el('kw').value.trim();if(q)choose(q);};
el('find').onclick=function(){
  var f=el('search');f.hidden=!f.hidden;
  if(!f.hidden){
    el('config').hidden=true;el('kw').value='';el('kw').focus();suggest();
    if(!batch)extend();
  }
};
seed();seedPeople();
remember("死期将至",["现在快死了","我死了又死","Death's Game","Spiel des Todes","死期將至","現在快死了","sqjz"]);
function restore(){
  el('tools').hidden=el('actorMore').hidden=true;
  results=false;serial++;busy=false;el('grid').hidden=el('catalog').hidden=false;el('resultsBack').hidden=true;el('list').textContent='';
  el('config').hidden=true;el('search').hidden=true;el('retry').hidden=true;
  if(chosen){chosen.focus();window.scrollTo(0,scrollY);}else el('channels').firstChild.focus();
  if(!pg&&!el('wall').children.length)loadPage();else if(el('more').getAttribute('data-retry'))msg('当前显示备用片单');else notice(more?'加载更多 ↓':'已到底 · 返回顶部');
  photos();
}
el('resultsBack').onclick=restore;

function openItem(it,target){
        if(pending){actorToken++;pending=0;hasNext=true;}
        last=target;serial++;busy=false;msg('正在读取剧集…');window.scrollTo(0,0);
        var src=sources.filter(function(s){return it.sourceUrl?s.url===it.sourceUrl:s.key===it.sourceKey;})[0];
        if(!src){msg('片源已变更，请重新搜索');return;}
        request('detail?id='+enc(it.vodId)+'&source='+enc(JSON.stringify(src)),null,function(d){
          if(d.videoInfo&&d.videoInfo.actor)credit({cast:d.videoInfo.actor,name:it.name,vodId:it.vodId,year:it.year,area:it.area,typeName:it.typeName,sourceUrl:src.url,sourceName:src.name});
          eps=d.episodes||[];if(!eps.length){msg('此片源没有可播放的剧集');return;}
          show('detail');el('title').textContent=it.name+' · '+src.name;el('episodes').textContent='';
          eps.forEach(function(url,i){button('episodes',eps.length===1?'播放':'第 '+(i+1)+' 集',function(){start(i,false);});});
          el('episodes').firstChild.focus();
        });
}
el('search').onsubmit=function(e){
  e.preventDefault();var wd=el('kw').value.trim();if(!wd)return;
  clearTimeout(timer);
  var top=matches(wd)[0];
  choose(top&&/^[a-z0-9 .'-]+$/i.test(wd)&&plain(wd).length>=2?top.entry.name:wd);
};
var resultName='',resultActor=null,filterState={},failures=0,pending=0,actorPage=1,hasNext=false,actorBatch=0;
function resetFilters(){filterState={kind:'全部',year:'全部',area:'全部',source:'全部',order:'默认'};}
function beginResults(wd,p){
  actorToken++;serial++;results=true;busy=false;resultName=wd;resultActor=p;items=[];failures=0;pending=0;
  el('choices').textContent='';resetFilters();el('grid').hidden=el('catalog').hidden=true;
  el('resultsBack').hidden=false;el('resultsBack').focus();window.scrollTo(0,0);
  el('search').hidden=el('config').hidden=el('retry').hidden=el('tools').hidden=true;
  el('list').textContent='';msg('正在搜索「'+wd+'」…');
}
function yearOf(it){var y=String(it.year||'').match(/(?:19|20)[0-9]{2}/);return y?Number(y[0]):0;}
function field(it,k){
  if(k==='year')return String(yearOf(it)||'未知');
  if(k==='source')return it.sourceName||'未知';
  if(k==='area')return it.area||'未知';
  return it.typeName||'未分类';
}
function options(k){
  if(k==='order')return ['默认','年份新 → 旧','年份旧 → 新','片名 A–Z'];
  var a=[];
  items.forEach(function(it){var x=field(it,k);if(a.indexOf(x)<0)a.push(x);});
  if(k==='year')a.sort(function(x,y){return (Number(y)||0)-(Number(x)||0);});
  return ['全部'].concat(a);
}
function pickFilter(k,b){
  var box=el('choices');box.textContent='';
  options(k).forEach(function(value){
    var btn=button('choices',value,function(){filterState[k]=value;box.textContent='';paint();b.focus();});
    if(filterState[k]===value)btn.className='primary';
  });
  box.firstChild.focus();
}
var filters={kind:'类型',year:'年份',area:'地区',source:'片源',order:'排序'};
Object.keys(filters).forEach(function(k){el('f'+k).onclick=function(){pickFilter(k,this);};});
el('allFilters').onclick=function(){resetFilters();el('choices').textContent='';paint();};
function paint(){
  el('tools').hidden=false;
  Object.keys(filters).forEach(function(k){
    var b=el('f'+k);b.textContent=filters[k]+' · '+filterState[k]+' ▾';
    b.hidden=k!=='order'&&options(k).length<=2&&filterState[k]==='全部';
  });
  el('allFilters').hidden=!items.length;
  el('forder').hidden=!items.length;
  var rows=items.filter(function(it){
    return ['kind','year','area','source'].every(function(k){return filterState[k]==='全部'||field(it,k)===filterState[k];});
  });
  var order=filterState.order;
  if(order==='片名 A–Z')rows.sort(function(a,b){return a.name.localeCompare(b.name,'zh-CN');});
  else if(order!=='默认')rows.sort(function(a,b){
    var x=yearOf(a),y=yearOf(b);if(!x||!y)return (y?1:0)-(x?1:0);
    return order==='年份新 → 旧'?y-x:x-y;
  });
  var status=(resultActor?'演员 · ':'片名 · ')+resultName+'　'+rows.length+' / '+items.length+' 条片源结果';
  if(pending)status+='　正在查找…';
  else if(failures)status+='　'+failures+' 个片源未响应';
  if(!pending&&!items.length&&resultActor)status+='　未找到匹配的演员表，可试试下方代表作或扩充片库。';
  msg(status);
  el('list').textContent='';
  rows.forEach(function(it){
    button('list',it.name,function(){openItem(it,this);},[it.year,it.typeName,it.area,it.sourceName,it.remarks].filter(Boolean).join(' · '));
  });
  el('actorMore').hidden=!resultActor||pending>0||!hasNext;
}
function shortcuts(p){
  el('films').textContent='';el('filmLabel').hidden=!p||!p.films.length;
  if(p)p.films.forEach(function(n){button('films',n,function(){searchTitle(n);});});
}
function searchTitle(wd){
  if(!sources.length){el('config').hidden=false;el('url').focus();msg('要播放「'+wd+'」，请先添加点播源或订阅。');return;}
  beginResults(wd,null);shortcuts(null);
  request('search',{wd:wd,sources:sources.slice(0,50),filterAdult:true},function(a){
    items=a.list||[];failures=(a.failures||[]).length;
    learn(items);paint();
    if(items.length)el('list').firstChild.focus();
  });
}
function searchActor(n){
  var p=personMap[plain(n)]||person(n)||{name:n,names:[n],films:[]};
  if(!sources.length){el('config').hidden=false;el('url').focus();msg('请先添加片源，再查找演员作品。');return;}
  beginResults(p.name,p);shortcuts(p);
  items=(credits[plain(p.name)]||[]).filter(function(it){return sources.some(function(s){return s.url===it.sourceUrl;});});
  actorPage=1;actorBatch=0;loadActor();
}
function loadActor(){
  var p=resultActor,stamp=++actorToken,group=sources.slice(actorBatch,actorBatch+8);
  var names=p.names.map(plain),page=actorPage,another=false;
  pending=group.length;hasNext=false;
  function done(failed){
    if(stamp!==actorToken)return;
    if(failed)failures++;
    pending--;
    if(pending)return;
    if(another&&page<5)actorPage++;
    else{actorBatch+=group.length;actorPage=1;}
    hasNext=actorBatch<sources.length;
    paint();
    if(document.activeElement===el('resultsBack')&&items.length)el('list').firstChild.focus();
  }
  paint();
  group.forEach(function(src){
    function lookup(castFilter){
      request('@catalog',{source:src,page:page,actor:p.name,castFilter:castFilter},function(a){
      if(stamp!==actorToken)return;
      var matched=false;
      (a.items||[]).forEach(function(it){
        if(!castOf(it).some(function(who){return names.indexOf(plain(who))!==-1;}))return;
        matched=true;
        if(!items.some(function(x){return x.sourceUrl===it.sourceUrl&&x.vodId===it.vodId;})){
          credit(it);items.push(it);remember(it.name,it.aliases);
        }
      });
      if(!matched&&!castFilter){lookup(true);return;}
      if(matched&&a.more)another=true;
      done(false);
      },function(){done(true);});
    }
    lookup(false);
  });
}
el('actorMore').onclick=function(){if(!pending&&resultActor)loadActor();};
resetFilters();

el('back').onclick=function(){show('home');if(!results)restore();else if(last)last.focus();};
function start(i,p){
  var u=eps[i];if(!valid(u)){msg('该播放地址不受支持');return;}
  clearTimeout(seekTimer);seekTimer=null;show('player');idx=i;proxy=p||/^http:/i.test(u);el('mode').hidden=/^http:/i.test(u);
  el('next').hidden=i+1>=eps.length;v.focus();
  var token=serial;
  msg('正在加载第 '+(i+1)+' 集…');
  v.onerror=function(){if(token===serial)msg('播放失败，请切换线路或返回选择其他片源。');};
  v.onplaying=function(){if(!seekTimer)playInfo();};
  v.src=proxy?'/api/proxy?url='+enc(u):u;
  var task=v.play();if(task&&task.catch)task.catch(function(){if(token===serial&&!v.error)msg('请按播放键开始。');});
}
var seekTimer;
function playInfo(){msg('第 '+(idx+1)+' 集 · '+(proxy?'站内转发':'直连')+'　← / → 跳转 10 秒　↓ 操作栏　↑ 回到视频');}
function clock(n){var m=Math.floor(n/60),s=Math.floor(n%60);return m+':'+(s<10?'0':'')+s;}
function seek(delta){
  var low=0,high=v.duration,now=v.currentTime;
  if(!isFinite(now))return;
  if(!isFinite(high)){
    if(!v.seekable||!v.seekable.length)return;
    low=v.seekable.start(0);high=v.seekable.end(v.seekable.length-1);
  }
  if(!(high>low))return;
  var to=Math.max(low,Math.min(high,now+delta));
  try{v.currentTime=to;}catch(ignore){return;}
  msg((delta<0?'◀  ':'▶  ')+clock(to)+' / '+clock(high));
  clearTimeout(seekTimer);seekTimer=setTimeout(function(){seekTimer=null;if(screen==='player')playInfo();},1400);
  return true;
}
el('play').onclick=function(){if(v.paused)v.play();else v.pause();v.focus();};
el('full').onclick=function(){v.focus();var fn=v.requestFullscreen||v.webkitRequestFullscreen||v.webkitEnterFullscreen;if(fn)fn.call(v);else msg('请使用播放器的全屏按钮');};
el('mode').onclick=function(){start(idx,!proxy);};
el('next').onclick=function(){if(idx+1<eps.length)start(idx+1,proxy);};
el('stop').onclick=function(){v.pause();v.onerror=v.onplaying=null;v.removeAttribute('src');v.load();show('detail');el('episodes').children[idx].focus();};
document.addEventListener('keydown',function(e){
  var k=e.keyCode,t=document.activeElement;
  if(screen==='player'){
    var fs=document.fullscreenElement||document.webkitFullscreenElement||v.webkitDisplayingFullscreen;
    var onVideo=t===v||t===document.body||fs;
    if((k===37||k===39)&&onVideo){
      if(seek(k===37?-10:10))e.preventDefault();
      return;
    }
    if(fs)return;
    if(k===40&&onVideo){e.preventDefault();el('play').focus();return;}
    if(k===38&&!onVideo){e.preventDefault();v.focus();return;}
  }
  if(screen==='home'&&!el('search').hidden){
    if(k===27||k===461){e.preventDefault();el('search').hidden=true;el('find').focus();return;}
    if(t===el('kw')&&k===40){
      clearTimeout(timer);suggest();
      if(el('suggest').firstChild){e.preventDefault();el('suggest').firstChild.focus();return;}
    }
    if(t.parentNode===el('suggest')&&k===38&&Array.prototype.indexOf.call(el('suggest').children,t)<(window.innerWidth<=850?2:3)){
      e.preventDefault();el('kw').focus();return;
    }
  }
  if(k===461||k===27||(k===8&&t.tagName!=='INPUT')){
    if(screen==='home'&&results){e.preventDefault();restore();return;}
    if(screen==='player'||screen==='detail'){e.preventDefault();el(screen==='player'?'stop':'back').click();}return;
  }
  if(k<37||k>40||t===v||(t.tagName==='INPUT'&&(k===37||k===39)))return;
  if(t.className==='poster'&&(k===38||k===40)){
    var cards=el('wall').children,at=Array.prototype.indexOf.call(cards,t);
    var columns=window.innerWidth<=850?3:6,step=k===40?columns:-columns;
    if(at+step>=0&&at+step<cards.length){e.preventDefault();cards[at+step].focus();photos();return;}
    if(k===40){e.preventDefault();el('more').focus();loadPage();return;}
  }
  var nodes=document.querySelectorAll('input,button,video'),best=null,min=Infinity;
  var r=t.getBoundingClientRect(),h=k===37||k===39;
  for(var i=0;i<nodes.length;i++){
    var n=nodes[i];if(!n.offsetWidth||n===t)continue;
    var b=n.getBoundingClientRect(),dx=(b.left+b.right-r.left-r.right)/2,dy=(b.top+b.bottom-r.top-r.bottom)/2;
    var along=(h?dx:dy)*(k===37||k===38?-1:1),cross=Math.abs(h?dy:dx);
    if(along<3||(h&&cross>35))continue;
    var score=along+cross*1.6;
    if(score<min){min=score;best=n;}
  }
  if(best){e.preventDefault();best.focus();if(best.className==='poster')photos();}
},true);
boot();
})();
</script></body></html>`;
