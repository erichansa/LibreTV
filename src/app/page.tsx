'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { actorSearch, applyFilters, buildIndex, catalog, choices, emptyFilters, fieldKeys, fields, suggest, type Metadata, type Row } from '@/lib/smart-search';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Header } from '@/components/header';
import { RecommendSection } from '@/components/douban-section';
import { DetailModal } from '@/components/detail-modal';
import { AggregatedCard, aggregateResults } from '@/components/video-card';
import { useAppStore, resolveSource, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { api } from '@/lib/client-api';
import type { SearchResultItem, SourceSearchOutcome } from '@/lib/types';
import { SearchHistoryDropdown, useSearchHistory } from '@/components/search-history';
import { cn, formatDisableTtl, validateSourceUrl } from '@/lib/utils';
import { useToast } from '@/components/toast';
import { EmptyState } from '@/components/states';
import { Icon } from '@/components/icon';
import { SiteFooter } from '@/components/site-footer';

/**
 * 首页：搜索（URL ?s= 驱动，可后退/分享）+ 豆瓣推荐。
 * 搜索状态由 React Query 管理，失败源在结果区顶部以非阻塞方式展示。
 */
/** 搜索结果分批渲染的批大小：一次挂载上千张卡片会明显掉帧 */
const RESULT_PAGE_SIZE = 60;
const resultKey=(query:string,actor:boolean)=>'libretv.results.v1.'+JSON.stringify([query,actor]);
type ResultPosition={key:string;filters:typeof emptyFilters;count:number;y:number;name:string;year?:string;offset:number};

export default function HomePage() {
  return (
    <Suspense>
      <HomeContent />
    </Suspense>
  );
}

function HomeContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const urlQuery = searchParams.get('s') || '';
  // 精确订阅所需字段（对齐 live 页的做法）：搜索流式期间逐源写健康度、
  // 打开设置抽屉/历史面板等无关 store 变化，都不应触发首页整树重渲染
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const sourceHealth = useAppStore((s) => s.sourceHealth);
  const subscriptions = useAppStore((s) => s.subscriptions);
  const [input, setInput] = useState(urlQuery);
  const [detailItem, setDetailItem] = useState<SearchResultItem | null>(null);
  /** 流式搜索中已结算的源（data 就绪前用于增量渲染） */
  const [streamedOutcomes, setStreamedOutcomes] = useState<SourceSearchOutcome[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  // URL 驱动搜索：?s= 变化时回填输入框
  useEffect(() => {
    setInput(urlQuery);
  }, [urlQuery]);

  // 源名回显：失败/停用提示里显示友好名称而非裸 key
  const sourceName = (key: string) =>
    customAPIs.find((a) => a.key === key)?.name ??
    envSources.find((a) => a.key === key)?.name ??
    key;

  const selectedSources = useMemo(() => {
    // selectedKeys 可能含历史残留的重复 key：按 key 去重，避免同源重复搜索
    const seen = new Set<string>();
    return selectedKeys
      .map((key) => resolveSource({ customAPIs, envSources }, key))
      .filter((s): s is NonNullable<typeof s> => {
        if (!s || !validateSourceUrl(s.url) || seen.has(s.key)) return false;
        seen.add(s.key);
        return true;
      })
      // 自动停用期内的源不参与搜索（到期自动恢复）
      .filter((s) => !isSourceDisabled({ sourceHealth }, s.key))
      // 所属订阅被整体停用的源同样跳过（无损：各源勾选状态保留，重新启用即恢复）
      .filter((s) => !isInDisabledSubscription({ subscriptions }, s.key));
  }, [customAPIs, envSources, selectedKeys, sourceHealth, subscriptions]);
  const disabledSources = useMemo(
    () => selectedKeys.filter((key) => isSourceDisabled({ sourceHealth }, key)),
    [selectedKeys, sourceHealth]
  );
  // 来自已关闭订阅的源：勾选状态还在，但本次搜索用不到，必须明确告知
  const offSubscriptionSources = useMemo(
    () =>
      selectedKeys.filter(
        (key) => !isSourceDisabled({ sourceHealth }, key) && isInDisabledSubscription({ subscriptions }, key)
      ),
    [selectedKeys, sourceHealth, subscriptions]
  );

  const searchHistory = useSearchHistory(input);
  const actorQuery = searchParams.get('by') === 'actor';
  const [actorMode, setActorMode] = useState(actorQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [filters, setFilters] = useState(emptyFilters);
  const [metadata, setMetadata] = useState<Metadata[]>([]);
  const [known, setKnown] = useState<Row[]>([]);
  const [loadingIndex, setLoadingIndex] = useState(false);
  const pageIndex = useRef(0);
  const queryClient = useQueryClient();
  const index = useMemo(() => buildIndex(metadata), [metadata]);
  const actor = useMemo(() => actorQuery ? index.people.find(p => p.names.includes(urlQuery)) : undefined, [index, actorQuery, urlQuery]);
  const hints = useMemo(() => suggest(actorMode ? index.people : index.titles, input), [index, actorMode, input]);
  const withHints = open && !!input.trim();
  const historyVisible = searchHistory.visible && !input.trim() && !actorMode;
  const expanded = historyVisible || withHints;
  const highlighted = active >= 0 ? active : (/^[a-z0-9 .'-]+$/i.test(input.trim()) && input.trim().length>=2 && hints.length ? 0 : hints.length);
  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (withHints && active>=0) document.getElementById('suggest-'+active)?.scrollIntoView({block:'nearest'});
  },[withHints,active]);

  function learn(rows: Metadata[]) {
    setMetadata(prev => {
      const byName = new Map(prev.map(row => [row.name, row]));
      for (const { name, aliases, cast } of rows) {
        if (!name) continue;
        const old = byName.get(name);
        byName.set(name, {name, aliases: aliases || old?.aliases, cast: cast || old?.cast});
      }
      return Array.from(byName.values()).slice(-1200);
    });
  }
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('home.titles.v1') || '[]');
      if (Array.isArray(saved)) learn(saved.filter(r => typeof r?.name === 'string' &&
        (!r.cast || typeof r.cast === 'string') && (!r.aliases || (Array.isArray(r.aliases) && r.aliases.every((a:unknown) => typeof a === 'string')))));
    } catch { /* Optional local cache. */ }
    const cache = queryClient.getQueryCache();
    function collect(key:unknown, data:unknown) {
      if (!data || !['douban','hot-list','bangumi-calendar','home-feed'].includes(String(key))) return;
      const d = data as {pages?:{items:{title:string}[]}[]; items?:{title:string}[]; days?:{items:{title:string}[]}[]};
      const titles = d.items || d.days?.flatMap(day => day.items) || d.pages?.slice(-1)[0]?.items || [];
      if (titles.length) learn(titles.map(t => ({ name:t.title })));
    }
    cache.getAll().forEach(q => collect(q.queryKey[0], q.state.data));
    return cache.subscribe(event => {
      if (event.type === 'updated' && event.action.type === 'success') collect(event.query.queryKey[0], event.query.state.data);
    });
  }, [queryClient]);
  useEffect(() => {
    if (metadata.length) {
      try { localStorage.setItem('home.titles.v1', JSON.stringify(metadata)); } catch { /* Storage may be disabled. */ }
    }
  }, [metadata]);
  useEffect(() => {
    // Safari can blur the input with a null relatedTarget before a suggestion click.
    // Only dismiss on a real outside interaction, never on a transient blur.
    const dismiss = (e:Event) => {
      if (e.target !== document.body && !wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);
  useEffect(() => {
    setActorMode(actorQuery); setActive(-1); setOpen(false); setStreamedOutcomes([]);
  }, [actorQuery,urlQuery]);
  async function expandIndex(silent = false) {
    const sources = selectedSources.filter(s => !s.isAdult);
    if (!sources.length || loadingIndex) return;
    const pos = pageIndex.current++;
    setLoadingIndex(true);
    try {
      const data = await catalog(sources[pos % sources.length], 1 + Math.floor(pos / sources.length), new AbortController().signal);
      learn(data.items);
      setKnown(prev => [...prev,...data.items].slice(-1000));
      if (!silent) toast('已读取 ' + data.items.length + ' 条片库记录', 'info');
    } catch {
      if (!silent) toast('片源暂时无法加载，请重试', 'warning');
    } finally { setLoadingIndex(false); }
  }

  const searchQuery = useQuery({
    queryKey: [actorQuery ? 'actor-search' : 'search', urlQuery, selectedKeys, yellowFilter],
    // 与 runSearch 的截断规则保持一致：顶栏搜索 / 手动构造长链接不会绕过上限
    queryFn: ({ signal }) => {
      setStreamedOutcomes([]);
      if (actorQuery) return actorSearch(urlQuery.slice(0,100),actor,selectedSources.filter(s => !s.isAdult),signal,known);
      return api.search(urlQuery.slice(0, 100), selectedSources, yellowFilter, {
        signal,
        // 逐源结算即更新：结果边搜边渲染，同时滚动健康度
        onSource: (outcome) => {
          setStreamedOutcomes((prev) => [...prev, outcome]);
          for (const ev of useAppStore.getState().recordSourceHealth([outcome])) {
            toast(
              ev.permanent
                ? `「${sourceName(ev.key)}」多次失败，已停止参与搜索，可在设置中恢复`
                : `「${sourceName(ev.key)}」连续超时/失败，已停用 ${formatDisableTtl(ev.ttlMs ?? 0)}`,
              'warning'
            );
          }
        },
      });
    },
    enabled: Boolean(urlQuery) && selectedSources.length > 0,
    // 5 分钟内从播放页返回时直接使用缓存，不重新搜索（服务端另有 60s 结果缓存兜底）
    staleTime: 300_000,
    gcTime: 4*60*60*1000,
  });

  // 最近搜索改为搜索框下拉（聚焦展开、按输入过滤），不再常驻首屏


  useEffect(() => {
    if (searchQuery.data?.list.length) learn(searchQuery.data.list);
  }, [searchQuery.data]);

  const runSearch = (q: string, byActor = false) => {
    const query = q.trim().slice(0, 100);
    if (!query) {
      toast('请输入搜索内容', 'info');
      inputRef.current?.focus();
      return;
    }
    setInput(query); setActorMode(byActor); setActive(-1); setOpen(false); searchHistory.close();
    inputRef.current?.blur();
    if (selectedSources.length === 0) {
      toast('请先在设置中添加并勾选点播源', 'warning');
      return;
    }
    setFilters(emptyFilters);setVisibleCount(RESULT_PAGE_SIZE);
    try {sessionStorage.removeItem(resultKey(query,byActor));}catch { /* Storage is optional. */ }
    router.push('/?s=' + encodeURIComponent(query) + (byActor ? '&by=actor' : ''), { scroll: true });
    if (!byActor) searchHistory.record(query);
  };

  const pickHistory = (text: string) => {
    setInput(text);
    searchHistory.close();
    runSearch(text);
  };

  const isSearching = Boolean(urlQuery) && searchQuery.isFetching && !searchQuery.data;
  // 聚合数据未就绪时，用已结算源的结果增量渲染（健康源不再等坏源超时）
  const streamedList = useMemo(
    () => streamedOutcomes.flatMap((o) => o.list),
    [streamedOutcomes]
  );
  const list = useMemo(
    () => searchQuery.data?.list ?? (isSearching ? streamedList : []),
    [searchQuery.data, isSearching, streamedList]
  );
  const failures =
    searchQuery.data?.failures ??
    streamedOutcomes
      .filter((o) => !o.ok)
      .map((o) => ({ sourceKey: o.sourceKey, error: o.error || '请求失败', timedOut: o.timedOut }));
  // 跨源同名聚合：同名影片合并为一张卡片，展开后可选择具体来源
  const filtered = useMemo(() => applyFilters(list,filters),[list,filters]);
  const groups = useMemo(() => aggregateResults(filtered), [filtered]);
  const options = useMemo(() => fieldKeys.map(k => ({k,values:choices(list,k)})),[list]);
  function submit(literal=false) {
    const raw = input.trim();
    const auto = /^[a-z0-9 .'-]+$/i.test(raw) && raw.length >= 2;
    const target = literal ? raw : (withHints ? hints[active]?.name : undefined) || (auto ? hints[0]?.name : undefined) || raw;
    runSearch(target,actorMode);
  }

  // 分批渲染：新一次搜索（groups 变化）时重置回首批
  const [visibleCount, setVisibleCount] = useState(RESULT_PAGE_SIZE);
  const visibleGroups = useMemo(() => groups.slice(0, visibleCount), [groups, visibleCount]);
  const [returnTo,setReturnTo]=useState<ResultPosition|null>(null);
  const grid=useRef<HTMLDivElement>(null);
  const key=resultKey(urlQuery,actorQuery);
  useEffect(()=>{
    let saved:ResultPosition|null=null;
    try {
      const row=JSON.parse(sessionStorage.getItem(key)||'null');
      if(row?.key===key && row.filters && Number.isFinite(row.y) && Number.isInteger(row.count))saved=row;
    } catch { /* No saved position. */ }
    setFilters(saved?.filters??emptyFilters);
    setVisibleCount(saved?.count??RESULT_PAGE_SIZE);
    setReturnTo(saved);
  },[key]);
  useEffect(()=>{
    if(!returnTo || returnTo.key!==key || !searchQuery.data || !visibleGroups.length)return;
    const i=visibleGroups.findIndex(g=>g.name===returnTo.name && g.year===returnTo.year);
    let frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        const card=grid.current?.children[i];
        const y=card?window.scrollY+card.getBoundingClientRect().top-returnTo.offset:returnTo.y;
        window.scrollTo({top:Math.max(0,y),behavior:'instant'});
        try { sessionStorage.removeItem(key); } catch { /* Optional. */ }
        setReturnTo(null);
      });
    });
    return ()=>cancelAnimationFrame(frame);
  },[returnTo,key,searchQuery.data,visibleGroups]);
  function saveResult(index:number){
    const group=visibleGroups[index];
    const pos:ResultPosition={key,filters,count:visibleCount,y:window.scrollY,name:group.name,year:group.year,
      offset:grid.current?.children[index]?.getBoundingClientRect().top??0};
    try { sessionStorage.setItem(key,JSON.stringify(pos)); } catch { /* Optional. */ }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main className="relative flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        {/* 首屏氛围渐变 */}
        {!urlQuery && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-[420px] -z-10"
            style={{
              background:
                'radial-gradient(60% 60% at 50% 0%, rgba(35,173,229,0.10) 0%, rgba(35,173,229,0.03) 45%, transparent 75%)',
            }}
          />
        )}

        {/* 搜索区 */}
        <section className={cn('flex flex-col items-center', urlQuery ? 'mb-6' : 'mt-8 mb-8')}>
          {!urlQuery && (
            <header className="text-center mb-6">
              <h1 className="text-4xl sm:text-5xl font-bold brand-gradient">LibreTV</h1>
            </header>
          )}
          {urlQuery && <h1 className="sr-only">LibreTV 视频搜索</h1>}
          {/* 定位容器比胶囊宽一圈：浮层按它的宽度对齐，接缝处不会与胶囊边框错位 1px */}
          <div ref={wrapper} className="relative w-full max-w-2xl">
          <div className="flex items-center gap-1 mb-2 text-sm">
            {['片名','演员'].map((label,i) => (
              <button type="button" key={label} aria-pressed={actorMode===(i===1)}
                className={cn('px-4 py-1.5 rounded-lg font-medium',actorMode===(i===1)?'bg-accent/15 text-accent':'text-muted hover:bg-hover')}
                onClick={()=>{
                  setActorMode(i===1);setActive(-1);setOpen(true);searchHistory.close();
                  inputRef.current?.focus();inputRef.current?.select();
                }}>{label}</button>
            ))}
            <button type="button" className="ml-auto text-xs text-muted hover:text-accent px-2 py-2"
              disabled={loadingIndex} onClick={()=>void expandIndex()}>
              {loadingIndex?'载入中…':'扩充片库'}
            </button>
          </div>
          <div ref={searchHistory.containerRef} className="relative w-full max-w-2xl">
            <form
              className="w-full"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {/* 输入框与搜索按钮合并为一个胶囊：内部无边框，焦点态由容器统一表达；
                  下拉展开时改为「上圆下直」并隐去底边，与下方浮层拼成同一个面板 */}
              <div
                className={cn(
                  // 12px 圆角矩形（非胶囊）：收起态与展开态共用同一组上圆角，
                  // 展开时输入框这部分形状完全不发生变化，上下圆角也与下拉保持一致；
                  // 右侧与上下不留内边距，由搜索按钮拉伸填满、与搜索框边缘贴合
                  'flex items-stretch min-h-12 pl-4 border',
                  'transition-[background-color,border-color,border-radius] duration-200',
                  expanded
                    ? // 展开时：外框（含上圆角）沿用输入框的聚焦样式不变，只把底边改为内部分隔线，
                      // 使输入区在展开状态下仍是边界清晰的独立输入框，而非与列表糊成一片
                      'rounded-t-xl rounded-b-none border-accent border-b-line bg-surface-raised'
                    : 'rounded-xl border-line bg-chip focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/40'
                )}
              >
                <input
                  ref={inputRef}
                  className="flex-1 min-w-0 pr-2 bg-transparent text-base sm:text-sm text-content placeholder:text-faint focus:outline-none"
                  placeholder={actorMode?'演员姓名、首字母或英文名，如 ldh、Jackie':'片名、拼音首字母或英文，如 lldq、bat'}
                  autoComplete="off" spellCheck={false}
                  value={input}
                  maxLength={100}
                  onChange={(e) => {
                    setInput(e.target.value); setActive(-1); setOpen(true);
                    searchHistory.resetActive();
                  }}
                  onFocus={()=>{
                    setOpen(true);searchHistory.onFocus();
                    if(!pageIndex.current) void expandIndex(true);
                  }}
                  onKeyDown={e=>{
                    if(e.nativeEvent.isComposing)return;
                    if(e.key==='Escape'){setActive(-1);setOpen(false);searchHistory.close();return;}
                    if(e.key==='Enter'&&e.shiftKey){e.preventDefault();submit(true);return;}
                    if(withHints && (e.key==='ArrowDown'||e.key==='ArrowUp')){
                      e.preventDefault();
                      const count=hints.length+1;
                      setActive((highlighted+(e.key==='ArrowDown'?1:count-1))%count);
                    }else if(withHints&&e.key==='Enter'&&active===hints.length){
                      e.preventDefault();submit(true);
                    }else if(historyVisible)searchHistory.onKeyDown(e,pickHistory);
                  }}
                  role="combobox"
                  aria-label={actorMode?"搜索演员":"搜索影片"}
                  aria-expanded={expanded}
                  aria-controls={withHints?"home-suggestions":"home-search-history"}
                  aria-autocomplete="list"
                  aria-activedescendant={
                    withHints ? 'suggest-'+highlighted : historyVisible && searchHistory.activeIndex >= 0
                      ? `home-search-history-${searchHistory.activeIndex}`
                      : undefined
                  }
                />
                {input && (
                  <button
                    type="button"
                    className="shrink-0 self-center mr-1 p-1.5 rounded-full text-faint hover:text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setInput(''); setActive(-1);setOpen(true);
                      searchHistory.resetActive();
                      inputRef.current?.focus();
                    }}
                    aria-label="清空"
                  >
                    <Icon name="close" className="w-4 h-4" />
                  </button>
                )}
                {/* 主操作按钮：贴合搜索框右端——右侧圆角跟随容器、左侧直角，展开时右下角
                    跟着容器一起改直角；按压改用亮度反馈（缩放会让贴合边缘露出缝隙） */}
                <button
                  type="submit"
                  className={cn(
                    'btn-primary shrink-0 px-4 font-medium transition-[background-color,filter] active:brightness-90',
                    '!rounded-l-none',
                    expanded ? '!rounded-tr-xl !rounded-br-none' : '!rounded-r-xl'
                  )}
                >
                  <Icon name="search" className="w-4 h-4" />
                  搜索
                </button>
              </div>
            </form>

            {/* 最近搜索：与输入框无缝拼接；浮层不占文档流，出现/消失不会顶动下方内容 */}
            {withHints && (
              <div id="home-suggestions" role="listbox" aria-label="搜索建议" className="max-h-[55vh] overflow-y-auto absolute z-40 w-full rounded-b-xl border border-t-0 border-accent shadow-xl bg-surface-raised p-1.5 text-sm">
                {[...hints.map(h=>h.name),input.trim()].map((name,i)=>{
                  const literal=i===hints.length;
                  const selected=highlighted===i;
                  return <button key={i} id={'suggest-'+i} type="button" role="option" aria-selected={selected}
                    className={cn('w-full flex items-center justify-between gap-3 px-3 py-2 text-left rounded-lg hover:bg-hover',selected?'bg-accent/15 text-accent':'text-content')}
                    onMouseDown={e=>e.preventDefault()}
                    onClick={()=>runSearch(name,actorMode)}>
                    <span className="truncate">{literal?'按原文搜「'+name+'」':name}</span>
                    <span className="shrink-0 text-xs text-muted">{literal?'Shift + Enter':actorMode?'演员':'片名'}</span>
                  </button>;
                })}
              </div>
            )}
            {historyVisible && (
              <SearchHistoryDropdown
                id="home-search-history"
                matches={searchHistory.matches}
                activeIndex={searchHistory.activeIndex}
                onPick={pickHistory}
                onRemove={searchHistory.remove}
                onClearAll={searchHistory.clearAll}
              />
            )}
          </div>
          </div>
        </section>

        {/* 搜索结果 */}
        {urlQuery && (
          <section aria-label="搜索结果" className="mb-10">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm text-muted">
                “<span className="text-content">{urlQuery}</span>” 的搜索结果
                {isSearching ? (
                  <span className="text-faint">
                    {actorQuery?'（正在核对演员表…）':'（已就绪 '+streamedOutcomes.length+'/'+selectedSources.length+' 个源…）'}
                  </span>
                ) : (
                  searchQuery.data && (
                    <span className="text-faint">
                      （{groups.length} 部影片 · {filtered.length}/{list.length} 条结果{failures.length > 0 && `，${failures.length} 个源失败`}）
                    </span>
                  )
                )}
              </h2>
            </div>

            {actorQuery && actor?.films.length ? (
              <div className="flex flex-wrap gap-2 mb-4 text-sm items-center">
                <span className="text-muted">代表作 · 点片名另查</span>
                {actor.films.map(film=><button key={film} className="btn-ghost btn-sm" onClick={()=>runSearch(film)}>{film}</button>)}
              </div>
            ) : null}
            {list.length>0 && <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              {options.map(({k,values})=>values.length>1||filters[k]?(
                <select key={k} aria-label={fields[k]} value={filters[k]}
                  className="rounded-lg border border-line bg-chip text-content px-3 py-2 max-w-full"
                  onChange={e=>setFilters({...filters,[k]:e.target.value})}>
                  <option value="">全部{fields[k]}</option>
                  {values.map(value=><option key={value} value={value}>{value}</option>)}
                </select>
              ):null)}
              <select aria-label="排序" value={filters.sort}
                onChange={e=>setFilters({...filters,sort:e.target.value})}
                className="rounded-lg border border-line bg-chip text-content px-3 py-2">
                <option value="">默认排序</option><option value="new">年份从新到旧</option>
                <option value="old">年份从旧到新</option><option value="name">片名 A–Z</option>
              </select>
              {Object.values(filters).some(Boolean)&&<button className="btn-ghost btn-sm" onClick={()=>setFilters(emptyFilters)}>重置筛选</button>}
            </div>}
            {failures.length > 0 && (
              <div className="mb-3 text-xs bg-chip rounded-lg px-3 py-2 flex flex-wrap gap-x-3 gap-y-1">
                <span className="text-faint">{isSearching ? '以下源暂时无响应：' : '部分点播源请求失败：'}</span>
                {failures.map((f) => (
                  <span key={f.sourceKey} className={f.timedOut ? 'text-warning' : 'text-faint'}>
                    {f.timedOut ? '⏱' : '✗'} {sourceName(f.sourceKey)}
                    {f.timedOut ? ' 超时' : ''}
                  </span>
                ))}
              </div>
            )}

            {disabledSources.length > 0 && (
              <div className="mb-3 text-xs text-faint bg-chip rounded-lg px-3 py-2">
                {disabledSources.length} 个源因连续超时/失败已暂停参与搜索（临时停用的到期自动恢复，
                长期停用的需在设置中手动恢复）：{disabledSources.map((key) => sourceName(key)).join('、')}
              </div>
            )}

            {offSubscriptionSources.length > 0 && (
              <div className="mb-3 text-xs text-faint bg-chip rounded-lg px-3 py-2">
                {offSubscriptionSources.length} 个源所属的订阅已停用，未参与本次搜索（在设置 → 数据源订阅中可重新启用）：
                {offSubscriptionSources.map((key) => sourceName(key)).join('、')}
              </div>
            )}

            {selectedSources.length === 0 ? (
              <NoSourceGuide hasSources={customAPIs.length > 0 || envSources.length > 0} />
            ) : list.length && !filtered.length ? (
              <EmptyState icon="search" title="没有符合筛选条件的影片" description="请重置筛选或选择其他条件" />
            ) : list.length > 0 ? (
              <>
                <div ref={grid} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start">
                  {visibleGroups.map((group,index) => (
                    <AggregatedCard
                      key={group.key}
                      group={group}
                      sources={selectedSources}
                      onOpen={(item) => {saveResult(index);setDetailItem(item);}}
                    />
                  ))}
                </div>
                {groups.length > visibleCount && (
                  <div className="flex justify-center mt-4">
                    <button
                      className="btn-ghost btn-sm"
                      onClick={() => setVisibleCount((v) => v + RESULT_PAGE_SIZE)}
                    >
                      加载更多（还有 {groups.length - visibleCount} 部）
                    </button>
                  </div>
                )}
              </>
            ) : isSearching ? (
              <ResultsSkeleton />
            ) : (
              <EmptyState
                icon="search"
                title="没有找到匹配的结果"
                description={actorQuery?'部分片源不提供演员检索，可点代表作按片名查找或更换片源':'请尝试其他关键词或更换点播源'}
                className="!py-16"
              />
            )}
          </section>
        )}

        {/* 首页推荐（有搜索时隐藏） */}
        {!urlQuery && (
          <RecommendSection
            sources={selectedSources}
            onPick={(title) => {
              setInput(title);
              runSearch(title);
            }}
          />
        )}
      </main>

      <SiteFooter />

      <DetailModal item={detailItem} onClose={() => setDetailItem(null)} />
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {Array.from({ length: 6 }).map((_, i) => (
        // 结构对齐真实结果卡（左侧缩略图 + 右侧文字块），避免占位与真实卡片形状不符
        <div key={i} className="card flex h-28 overflow-hidden">
          <div className="w-[105px] sm:w-[120px] shrink-0 bg-chip animate-pulse" />
          <div className="flex-1 p-2.5 space-y-2">
            <div className="h-4 w-3/4 rounded bg-chip animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-chip animate-pulse" />
            <div className="h-3 w-full rounded bg-chip animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** 无点播源 / 未勾选点播源时的引导（替代旧版首屏静默空白） */
function NoSourceGuide({ hasSources = false }: { hasSources?: boolean }) {
  return (
    <div className="border border-dashed border-line rounded-xl p-10 text-center max-w-lg mx-auto">
      <h3 className="text-content font-medium mb-2">{hasSources ? '尚未勾选点播源' : '先添加一个点播源'}</h3>
      <p className="text-sm text-muted leading-relaxed">
        {hasSources ? (
          <>点击右上角「设置」，勾选要参与搜索的点播源后重新搜索。</>
        ) : (
          <>
            LibreTV 不内置任何采集站。点击右上角「设置 → 添加 API」，填入一个
            Apple CMS 采集站地址（如 <code className="text-accent text-xs">https://example.com/api.php/provide/vod</code>），
            勾选后即可开始搜索。
          </>
        )}
      </p>
    </div>
  );
}
