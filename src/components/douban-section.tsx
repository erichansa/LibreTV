'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { DoubanItem, SourceConfig } from '@/lib/types';
import { DoubanCard } from './video-card';

const MOVIE_TAGS = ['热门', '经典', '豆瓣高分', '冷门佳片', '华语', '欧美', '韩国', '日本', '动作', '喜剧', '爱情', '科幻', '悬疑', '动画', '纪录片'];
const TV_TAGS = ['热门', '国产剧', '美剧', '英剧', '韩剧', '日剧', '港剧', '日本动画', '综艺', '纪录片'];
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const SORTS = { recommend:'热门', time:'最新', rank:'高分' } as const;
const CHANNELS = { movie:'电影', tv:'电视剧', cms:'片源更新', 'hot-list':'影视周榜', bangumi:'新番放送' } as const;
type Channel = keyof typeof CHANNELS;
type Sort = keyof typeof SORTS;
type Feed = { items: DoubanItem[]; more: boolean };
type PickTitle = (title: string) => void;

type Mark = {
  channel:Channel; sort:Sort; tag:string; sourceKey:string;
  id:string; offset:number; y:number; pages:number;
  weekday?:number|'all'; listId?:string;
};
const bookmarkKey='libretv.home.poster.v1';
let memoryMark:Mark|null=null;
function saveMark(mark:Mark|null){
  memoryMark=mark;
  try {
    if(mark) sessionStorage.setItem(bookmarkKey,JSON.stringify(mark));
    else sessionStorage.removeItem(bookmarkKey);
  } catch { /* Memory still works with website storage disabled. */ }
}
function readMark():Mark|null{
  try {
    const m=memoryMark || JSON.parse(sessionStorage.getItem(bookmarkKey)||'null');
    if(m && Object.hasOwn(CHANNELS,m.channel) && Object.hasOwn(SORTS,m.sort) &&
      typeof m.tag==='string' && typeof m.id==='string' && Number.isFinite(m.offset) &&
      Number.isFinite(m.y) && Number.isInteger(m.pages) && m.pages>0 && m.pages<=1000) return m;
  } catch { /* Ignore stale browser data. */ }
  return null;
}
type LocationProps={
  resume:Mark|null;
  pick:(title:string,position:Pick<Mark,'id'|'offset'|'pages'|'y'|'weekday'|'listId'>)=>void;
};
function PosterGrid({items,position,pick}:{
  items:DoubanItem[];position:{pages:number;weekday?:number|'all';listId?:string};pick:LocationProps['pick'];
}){
  const grid=useRef<HTMLDivElement>(null);
  return (
    <div ref={grid} data-poster-grid className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
      {items.map((item,i)=><DoubanCard key={itemKey(item)} item={item} onClick={()=>{
        const offset=grid.current?.children[i]?.getBoundingClientRect().top??0;
        pick(item.title,{...position,id:itemKey(item),offset,y:window.scrollY});
      }}/>)}
    </div>
  );
}

// Wait for both React and the router to finish laying out the restored row.
function useReturnToPoster(mark:Mark|null,items:DoubanItem[],ready:boolean){
  const done=useRef(false);
  useEffect(()=>{
    if(!mark||done.current||!ready||!items.length)return;
    const index=items.findIndex(item=>itemKey(item)===mark.id);
    let frame=0;
    const stop=()=>{done.current=true;cancelAnimationFrame(frame);saveMark(null);};
    frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        const card=document.querySelector('[data-poster-grid]')?.children[index];
        const target=card?window.scrollY+card.getBoundingClientRect().top-mark.offset:mark.y;
        window.scrollTo({top:Math.max(0,target),behavior:'instant'});
        stop();
      });
    });
    window.addEventListener('wheel',stop,{once:true});
    window.addEventListener('touchstart',stop,{once:true});
    return ()=>{
      cancelAnimationFrame(frame);
      window.removeEventListener('wheel',stop);
      window.removeEventListener('touchstart',stop);
    };
  },[mark,items,ready]);
}

function itemKey(item: DoubanItem) {
  return String(item.id || item.title);
}
function combine(pages: Feed[]) {
  const unique = new Map<string, DoubanItem>();
  for (const page of pages) {
    for (const item of page.items) {
      if (item.title && !unique.has(itemKey(item))) unique.set(itemKey(item), item);
    }
  }
  return Array.from(unique.values());
}
function nextPage(last: Feed, pages: Feed[]) {
  if (!last.more || !last.items.length || pages.length >= 1000) return undefined;
  // Some providers ignore the page offset and keep returning page one.
  const prior = new Set(pages.slice(0,-1).flatMap(page => page.items.map(itemKey)));
  return last.items.some(item => item.title && !prior.has(itemKey(item))) ? pages.length+1 : undefined;
}

async function fetchPage(type: 'movie'|'tv'|'cms', tag:string, sort:Sort, source:SourceConfig|undefined, page:number, signal:AbortSignal):Promise<Feed> {
  try {
    const response = await fetch('/LG', {
      method:'POST', headers:{'Content-Type':'application/json'}, signal,
      body:JSON.stringify({type,tag,sort,page,source}),
    });
    if (!response.ok) throw new Error('片单加载失败');
    const data = await response.json() as Feed;
    if (!Array.isArray(data.items)) throw new Error('无效片单');
    return {more:data.more,items:data.items.map(({id,title,cover,rating})=>({id,title,cover:cover||'',rating}))};
  } catch (error) {
    if (signal.aborted || type==='cms' || sort!=='recommend') throw error;
    const fallback = await api.douban(type,tag,(page-1)*20,20,signal);
    return {items:fallback.items,more:fallback.items.length===20};
  }
}

export function RecommendSection({onPick,sources=[]}:{onPick:PickTitle; sources?:SourceConfig[]}) {
  const enabled = useAppStore(s=>s.doubanEnabled);
  const preferred = useAppStore(s=>s.recommendSource);
  const [resume,setResume] = useState<Mark|null|undefined>(undefined);
  const [channel, setChannel] = useState<Channel>('movie');
  const [sort,setSort] = useState<Sort>('recommend');
  const [tag,setTag] = useState('热门');
  const [sourceKey,setSourceKey] = useState('');
  useEffect(()=>{
    const m=readMark();
    if(m){setChannel(m.channel);setSort(m.sort);setTag(m.tag);setSourceKey(m.sourceKey);}
    setResume(m);
  },[]);
  const available = sources.filter(s=>!s.isAdult);
  const source = available.find(s=>s.key===sourceKey) ?? available[0];
  const channels: Channel[] = ['movie','tv','cms',...(preferred==='bangumi'?['bangumi','hot-list'] as const:['hot-list','bangumi'] as const)];
  if (!enabled) return null;
  if (resume===undefined) return <GridSkeleton/>;
  const pick:LocationProps['pick']=(title,position)=>{
    saveMark({channel,tag,sort,sourceKey:source?.key??'',...position});
    onPick(title);
  };
  const cancelResume=()=>{setResume(null);saveMark(null);};
  const tags = channel==='movie'?MOVIE_TAGS:TV_TAGS;
  return (
    <section aria-label="影视推荐">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <div className="flex flex-wrap gap-1">
          {channels.map(id=>(
            <TypeButton key={id} active={id===channel} onClick={()=>{
              if(channel!==id){cancelResume();setChannel(id);setTag('热门');}
            }}>{CHANNELS[id]}</TypeButton>
          ))}
        </div>
        {(channel==='movie'||channel==='tv') && (
          <div className="flex bg-chip rounded-lg p-1" role="group" aria-label="片库排序">
            {(Object.keys(SORTS) as Sort[]).map(id=>(
              <TypeButton key={id} active={sort===id} onClick={()=>{cancelResume();setSort(id);}}>{SORTS[id]}</TypeButton>
            ))}
          </div>
        )}
      </div>
      {channel==='hot-list'?<HotListView resume={resume} pick={pick}/>:channel==='bangumi'?<BangumiView resume={resume} pick={pick}/>:(
        <>
          {channel==='cms'?(
            <div className="mb-4">
              {source ? <select aria-label="选择片源" value={source.key} onChange={e=>{cancelResume();setSourceKey(e.target.value);}}
                className="text-sm max-w-full rounded-lg bg-chip text-content border border-line py-2 px-3">
                {available.map(s=><option key={s.key} value={s.key}>{s.name}</option>)}
              </select> : <p className="text-muted text-sm">请先在设置中勾选可用的点播源。</p>}
            </div>
          ):(
            <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="片库分类">
              {tags.map(t=><ChipButton key={t} active={t===tag} onClick={()=>{cancelResume();setTag(t);}}>{t==='热门'?'全部':t}</ChipButton>)}
            </div>
          )}
          {(channel!=='cms'||source)&&<PosterFeed type={channel} tag={tag} sort={sort}
            source={channel==='cms'?source:undefined} pick={pick} resume={resume}
            key={JSON.stringify([channel,tag,sort,channel==='cms'?source?.key:null])}
            alternate={()=>{cancelResume();setChannel(channel==='cms'?'movie':source?'cms':'hot-list');setTag('热门');setSort('recommend');}}
            alternateName={channel==='cms'?'电影':source?'片源更新':'影视周榜'} />}
        </>
      )}
    </section>
  );
}

function PosterFeed({type,tag,sort,source,pick,resume,alternate,alternateName}:LocationProps & {
  type:'movie'|'tv'|'cms';tag:string;sort:Sort;source?:SourceConfig;alternate:()=>void;alternateName:string;
}) {
  const moreRef=useRef<HTMLDivElement>(null);
  const query=useInfiniteQuery({
    queryKey:['home-feed',type,tag,sort,source?.key,source?.url],
    initialPageParam:1,
    queryFn:({signal,pageParam})=>fetchPage(type,tag,sort,source,pageParam,signal),
    getNextPageParam:nextPage,
    staleTime:300000,
    gcTime:4*60*60*1000,
    refetchOnMount:resume?false:true,
    refetchOnWindowFocus:false,
    retry:1,
  });
  const {hasNextPage,fetchNextPage,isFetching,isError}=query;
  const items=useMemo(()=>combine(query.data?.pages||[]),[query.data]);
  const pages=query.data?.pages.length??0;
  const waiting=!!resume && pages<resume.pages && !!hasNextPage && !isError;
  useReturnToPoster(resume,items,!waiting);
  useEffect(()=>{
    if(waiting && !isFetching)void fetchNextPage({cancelRefetch:false});
  },[waiting,isFetching,fetchNextPage,pages]);
  useEffect(()=>{
    if(waiting)return;
    const target=moreRef.current;
    if (!target || !hasNextPage || isFetching || isError) return;
    let live=true;
    const load=()=>{if(live){live=false;void fetchNextPage({cancelRefetch:false});}};
    if(typeof IntersectionObserver==='undefined'){
      const check=()=>{if(target.getBoundingClientRect().top<=window.innerHeight+450)load();};
      window.addEventListener('scroll',check,{passive:true});
      check();
      return ()=>{live=false;window.removeEventListener('scroll',check);};
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting))load();
    },{rootMargin:'0px 0px 450px 0px'});
    observer.observe(target);
    return ()=>{live=false;observer.disconnect();};
  },[hasNextPage,fetchNextPage,isFetching,isError,items.length,waiting]);

  if(query.isPending)return <GridSkeleton/>;
  if(!items.length)return (
    <div className="text-center text-sm text-muted py-8">
      <p className="mb-3">{isError?'片单暂时无法加载':'当前分类暂无影片'}</p>
      <button className="btn-ghost btn-sm" onClick={()=>void query.refetch()}>重新加载</button>
      <button className="btn-ghost btn-sm" onClick={alternate}>查看{alternateName}</button>
    </div>
  );
  return (
    <>
      <PosterGrid items={items} pick={pick} position={{pages}}/>
      <div ref={moreRef} className="flex items-center justify-center py-6 text-sm text-muted" aria-live="polite">
        {isFetching?'正在加载更多影片…':isError?(
          <button className="btn-ghost btn-sm" onClick={()=>void (query.isFetchNextPageError?fetchNextPage():query.refetch())}>加载失败，点击重试</button>
        ):hasNextPage?(
          <button className="btn-ghost btn-sm" onClick={()=>void fetchNextPage({cancelRefetch:false})}>加载更多 ↓</button>
        ):'已显示全部 '+items.length+' 部'}
      </div>
    </>
  );
}

/** Bangumi 每日放送：星期筛选，一次拉全量无分页 */
function BangumiView({ pick,resume }:LocationProps) {
  const [weekday, setWeekday] = useState<number | 'all'>(resume?.weekday??'all');

  const query = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
  });

  let items: DoubanItem[] = [];
  if (query.data) {
    items = weekday === 'all'
      ? query.data.days.flatMap((d) => d.items)
      : (query.data.days.find((d) => d.weekday === weekday)?.items ?? []);
  }

  useReturnToPoster(resume,items,!query.isFetching);
  return (
    <section aria-label="新番放送推荐">
      <div className="flex flex-wrap gap-1.5 mb-4">
        <ChipButton active={weekday === 'all'} onClick={() => setWeekday('all')}>
          全部
        </ChipButton>
        {WEEKDAYS.map((name, i) => (
          <ChipButton key={name} active={weekday === i + 1} onClick={() => setWeekday(i + 1)}>
            {name}
          </ChipButton>
        ))}
      </div>

      {query.isError ? (
        <p className="text-center text-sm text-faint py-8">推荐内容加载失败，可稍后重试或在设置中关闭</p>
      ) : query.isLoading ? (
        <GridSkeleton />
      ) : (
        <PosterGrid items={items} pick={pick} position={{pages:1,weekday}}/>
      )}
    </section>
  );
}

const HOT_LISTS = [
  { id: 'douban_movie_weekly', label: '电影周榜' },
  { id: 'douban_tv_chinese', label: '国产剧周榜' },
  { id: 'douban_tv_global', label: '海外剧周榜' },
  { id: 'douban_show_chinese', label: '国内综艺' },
  { id: 'douban_show_global', label: '海外综艺' },
  { id: 'baidu_teleplay', label: '百度热播剧' },
];

/** 影视热榜（60s API）：豆瓣五个周榜 + 百度热播剧，chips 切换 */
function HotListView({pick,resume}:LocationProps) {
  const [listId, setListId] = useState(resume?.listId??HOT_LISTS[0].id);

  const query = useQuery({
    queryKey: ['hot-list', listId],
    queryFn: ({ signal }) => api.hotList(listId, signal),
  });

  const items = query.data?.items ?? [];

  useReturnToPoster(resume,items,!query.isFetching);
  return (
    <section aria-label="影视榜单推荐">
      <div className="flex flex-wrap gap-1.5 mb-4">
        {HOT_LISTS.map((l) => (
          <ChipButton key={l.id} active={listId === l.id} onClick={() => setListId(l.id)}>
            {l.label}
          </ChipButton>
        ))}
      </div>

      {query.isError ? (
        <p className="text-center text-sm text-faint py-8">推荐内容加载失败，可稍后重试或在设置中关闭</p>
      ) : query.isLoading ? (
        <GridSkeleton />
      ) : (
        <PosterGrid items={items} pick={pick} position={{pages:1,listId}}/>
      )}
    </section>
  );
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
      {Array.from({ length: 16 }).map((_, i) => (
        <div key={i}>
          <div className="aspect-[2/3] rounded-lg bg-chip animate-pulse" />
          <div className="h-3 mt-2 rounded bg-chip animate-pulse" />
        </div>
      ))}
    </div>
  );
}

function ChipButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={cn(
        'px-2.5 py-1 rounded-full text-xs transition-colors',
        active ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content hover:bg-hover'
      )}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

function TypeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={cn('px-3.5 py-1.5 rounded-md text-sm transition-colors', active ? 'bg-accent text-on-accent' : 'text-muted hover:text-content')}
      onClick={onClick}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}
