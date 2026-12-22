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
type Pick = (title: string) => void;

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

export function RecommendSection({onPick,sources=[]}:{onPick:Pick; sources?:SourceConfig[]}) {
  const enabled = useAppStore(s=>s.doubanEnabled);
  const preferred = useAppStore(s=>s.recommendSource);
  const [channel, setChannel] = useState<Channel>('movie');
  const [sort,setSort] = useState<Sort>('recommend');
  const [tag,setTag] = useState('热门');
  const [sourceKey,setSourceKey] = useState('');
  const available = sources.filter(s=>!s.isAdult);
  const source = available.find(s=>s.key===sourceKey) ?? available[0];
  const channels: Channel[] = ['movie','tv','cms',...(preferred==='bangumi'?['bangumi','hot-list'] as const:['hot-list','bangumi'] as const)];
  if (!enabled) return null;
  const tags = channel==='movie'?MOVIE_TAGS:TV_TAGS;
  return (
    <section aria-label="影视推荐">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <div className="flex flex-wrap gap-1">
          {channels.map(id=>(
            <TypeButton key={id} active={id===channel} onClick={()=>{
              if(channel!==id){setChannel(id);setTag('热门');}
            }}>{CHANNELS[id]}</TypeButton>
          ))}
        </div>
        {(channel==='movie'||channel==='tv') && (
          <div className="flex bg-chip rounded-lg p-1" role="group" aria-label="片库排序">
            {(Object.keys(SORTS) as Sort[]).map(id=>(
              <TypeButton key={id} active={sort===id} onClick={()=>setSort(id)}>{SORTS[id]}</TypeButton>
            ))}
          </div>
        )}
      </div>
      {channel==='hot-list'?<HotListView onPick={onPick}/>:channel==='bangumi'?<BangumiView onPick={onPick}/>:(
        <>
          {channel==='cms'?(
            <div className="mb-4">
              {source ? <select aria-label="选择片源" value={source.key} onChange={e=>setSourceKey(e.target.value)}
                className="text-sm max-w-full rounded-lg bg-chip text-content border border-line py-2 px-3">
                {available.map(s=><option key={s.key} value={s.key}>{s.name}</option>)}
              </select> : <p className="text-muted text-sm">请先在设置中勾选可用的点播源。</p>}
            </div>
          ):(
            <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="片库分类">
              {tags.map(t=><ChipButton key={t} active={t===tag} onClick={()=>setTag(t)}>{t==='热门'?'全部':t}</ChipButton>)}
            </div>
          )}
          {(channel!=='cms'||source)&&<PosterFeed type={channel} tag={tag} sort={sort}
            source={channel==='cms'?source:undefined} onPick={onPick}
            key={JSON.stringify([channel,tag,sort,channel==='cms'?source?.key:null])}
            alternate={()=>{setChannel(channel==='cms'?'movie':source?'cms':'hot-list');setTag('热门');setSort('recommend');}}
            alternateName={channel==='cms'?'电影':source?'片源更新':'影视周榜'} />}
        </>
      )}
    </section>
  );
}

function PosterFeed({type,tag,sort,source,onPick,alternate,alternateName}:{
  type:'movie'|'tv'|'cms';tag:string;sort:Sort;source?:SourceConfig;onPick:Pick;alternate:()=>void;alternateName:string;
}) {
  const moreRef=useRef<HTMLDivElement>(null);
  const query=useInfiniteQuery({
    queryKey:['home-feed',type,tag,sort,source?.key,source?.url],
    initialPageParam:1,
    queryFn:({signal,pageParam})=>fetchPage(type,tag,sort,source,pageParam,signal),
    getNextPageParam:nextPage,
    staleTime:300000,
    refetchOnWindowFocus:false,
    retry:1,
  });
  const {hasNextPage,fetchNextPage,isFetching,isError}=query;
  const items=useMemo(()=>combine(query.data?.pages||[]),[query.data]);
  useEffect(()=>{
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
  },[hasNextPage,fetchNextPage,isFetching,isError,items.length]);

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
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
        {items.map(item=><DoubanCard key={itemKey(item)} item={item} onClick={()=>onPick(item.title)}/>)}
      </div>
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
function BangumiView({ onPick }: { onPick: (title: string) => void }) {
  const [weekday, setWeekday] = useState<number | 'all'>('all');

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
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
          {items.map((item) => (
            <DoubanCard key={item.id} item={item} onClick={() => onPick(item.title)} />
          ))}
        </div>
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
function HotListView({ onPick }: { onPick: (title: string) => void }) {
  const [listId, setListId] = useState(HOT_LISTS[0].id);

  const query = useQuery({
    queryKey: ['hot-list', listId],
    queryFn: ({ signal }) => api.hotList(listId, signal),
  });

  const items = query.data?.items ?? [];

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
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
          {items.map((item) => (
            <DoubanCard key={item.id} item={item} onClick={() => onPick(item.title)} />
          ))}
        </div>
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
