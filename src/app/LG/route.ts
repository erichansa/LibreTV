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
</style></head>
<body><header>Libre<b>TV</b><small>LG　/　客厅版</small></header>
<noscript>请开启浏览器的 JavaScript 功能。</noscript>
<section id="login" hidden><h1>欢迎回来</h1><form id="auth"><input id="pw" type="password" placeholder="输入原站访问密码" aria-label="访问密码" required><button class="primary">进入</button></form></section>
<section id="home" hidden>
<form id="search"><input id="kw" placeholder="输入电影或剧集名称" aria-label="影片名称" required maxlength="100"><button class="primary">搜索</button><button type="button" id="settings">片源</button></form>
<div id="config" hidden><p id="count"></p><input id="url" placeholder="点播 API 或订阅网址" aria-label="片源网址"><button id="add">加点播源</button><button id="sub">加订阅</button><button id="clear">清除本机添加项</button></div>
</section>
<section id="detail" hidden><button id="back">‹ 返回搜索</button><h1 id="title"></h1><div id="episodes"></div></section>
<section id="player" hidden><video id="v" controls playsinline tabindex="0"></video><br><button id="stop">‹ 返回选集</button><button id="play" class="primary">播放 / 暂停</button><button id="full">全屏</button><button id="next">下一集</button><button id="mode">切换线路</button></section>
<div id="msg" role="status">正在连接 LibreTV…</div>
<button id="retry" onclick="location.reload()">重新加载</button>
<div id="list"></div>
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
  el('retry').hidden=true;
  msg(''); window.scrollTo(0,0);
}
function request(path,data,done,fail){
  var token=serial,x=new XMLHttpRequest();
  x.open(data?'POST':'GET','/api/'+path,true); x.timeout=65000;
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
  el('config').hidden=!!n;
  msg((n?'可搜索 '+Math.min(50,n)+' 个片源。':'请添加点播源或订阅。')+(errors?' 有 '+errors+' 个订阅加载失败。':''));
  el(n?'kw':'url').focus();
}
function boot(){
  show('loading');msg('正在读取站点设置…');
  request('status',null,function(a){
    if(!a.passwordRequired){msg('请先在服务器配置访问密码。');return;}
    if(!a.verified){show('login');el('pw').focus();return;}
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
el('search').onsubmit=function(e){
  e.preventDefault();var wd=el('kw').value.trim();if(!wd)return;
  if(!sources.length){ready(0);return;}
  serial++;el('config').hidden=true;el('list').textContent='';msg('正在搜索「'+wd+'」…');
  request('search',{wd:wd,sources:sources.slice(0,50),filterAdult:true},function(a){
    items=a.list||[];msg('找到 '+items.length+' 条结果'+(a.failures&&a.failures.length?' · '+a.failures.length+' 个源未响应':''));
    items.forEach(function(it){
      button('list',it.name,function(){
        last=this;serial++;msg('正在读取剧集…');
        var src=sources.filter(function(s){return s.key===it.sourceKey;})[0];
        if(!src){msg('片源已变更，请重新搜索');return;}
        request('detail?id='+enc(it.vodId)+'&source='+enc(JSON.stringify(src)),null,function(d){
          eps=d.episodes||[];if(!eps.length){msg('此片源没有可播放的剧集');return;}
          show('detail');el('title').textContent=it.name+' · '+src.name;el('episodes').textContent='';
          eps.forEach(function(url,i){button('episodes',eps.length===1?'播放':'第 '+(i+1)+' 集',function(){start(i,false);});});
          el('episodes').firstChild.focus();
        });
      },[it.year,it.remarks,it.sourceName].filter(Boolean).join(' · '));
    });
    if(items.length)el('list').firstChild.focus();
  });
};
el('back').onclick=function(){show('home');if(last)last.focus();};
function start(i,p){
  var u=eps[i];if(!valid(u)){msg('该播放地址不受支持');return;}
  show('player');idx=i;proxy=p||/^http:/i.test(u);el('mode').hidden=/^http:/i.test(u);
  el('next').hidden=i+1>=eps.length;el('play').focus();
  var token=serial;
  msg('正在加载第 '+(i+1)+' 集…');
  v.onerror=function(){if(token===serial)msg('播放失败，请切换线路或返回选择其他片源。');};
  v.onplaying=function(){msg('第 '+(i+1)+' 集 · '+(proxy?'站内转发':'直连'));};
  v.src=proxy?'/api/proxy?url='+enc(u):u;
  var task=v.play();if(task&&task.catch)task.catch(function(){if(token===serial&&!v.error)msg('请按播放键开始。');});
}
el('play').onclick=function(){if(v.paused)v.play();else v.pause();};
el('full').onclick=function(){var fn=v.requestFullscreen||v.webkitRequestFullscreen||v.webkitEnterFullscreen;if(fn)fn.call(v);else msg('请使用播放器的全屏按钮');};
el('mode').onclick=function(){start(idx,!proxy);};
el('next').onclick=function(){if(idx+1<eps.length)start(idx+1,proxy);};
el('stop').onclick=function(){v.pause();v.onerror=v.onplaying=null;v.removeAttribute('src');v.load();show('detail');el('episodes').children[idx].focus();};
document.addEventListener('keydown',function(e){
  var k=e.keyCode,t=document.activeElement;
  if(k===461||k===27||(k===8&&t.tagName!=='INPUT')){
    if(screen==='player'||screen==='detail'){e.preventDefault();el(screen==='player'?'stop':'back').click();}return;
  }
  if(k<37||k>40||t===v||(t.tagName==='INPUT'&&(k===37||k===39)))return;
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
  if(best){e.preventDefault();best.focus();}
});
boot();
})();
</script></body></html>`;
