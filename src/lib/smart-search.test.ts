import { describe, expect, it } from 'vitest';
import { buildIndex, suggest, emptyFilters, applyFilters, choices } from './smart-search';

const {titles, people} = buildIndex([{name:'测试电影',aliases:['New Film'],cast:'张三、测试演员'}]);

describe('首页联想', () => {
  it.each([['lldq','流浪地球'],['ldlq','流浪地球'],['bat','蝙蝠侠'],['BATMN','蝙蝠侠'],['csdy','测试电影'],['new fi','测试电影']])('%s → %s',(q,n)=>{
    expect(suggest(titles,q)[0]?.name).toBe(n);
  });
  it.each([['ldh','刘德华'],['zxc','周星驰'],['jackei','成龙'],['csyy','测试演员']])('演员 %s → %s',(q,n)=>{
    expect(suggest(people,q)[0]?.name).toBe(n);
  });
  it('组合筛选，未知年份排在末尾，保留输入顺序',()=>{
    const rows=['2004','2022',''].map((year,i)=>({name:String(i),year,area:i?'香港':'内地',vodId:String(i),sourceKey:'a',sourceName:'A'}));
    expect(choices(rows,'year')).toEqual(['2022','2004','未知']);
    expect(applyFilters(rows,{...emptyFilters,area:'香港',sourceName:'A',sort:'old'}).map(x=>x.name)).toEqual(['1','2']);
    expect(applyFilters(rows,{...emptyFilters,sort:'new'}).map(x=>x.name)).toEqual(['1','0','2']);
    expect(rows[0].year).toBe('2004');
  });
});
