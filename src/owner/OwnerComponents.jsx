import React,{useId} from 'react';
import {ArrowDown,ArrowUp,ChevronLeft,ChevronRight,Search} from 'lucide-react';
import {initials} from './mockData';

const crops={
 employees:{file:'employees',x:235,y:80,w:1187,h:167},
 services:{file:'services',x:235,y:80,w:1187,h:169},
 dashboard:{file:'dashboard',x:238,y:82,w:1178,h:165},
 customers:{file:'customers',x:255,y:114,w:1158,h:181},
 receipts:{file:'receipts',x:238,y:75,w:1176,h:155}
};
export function ReferenceArt({kind,className='',label,children}){
 if(['employeePromo','servicePromo','growth'].includes(kind))return null;
 const {file,x,y,w,h,fullWidth=1448,fullHeight=1086}=crops[kind];
 return <div className={`ow-art ow-art--${kind} ${className}`} role={label?'img':undefined} aria-label={label} aria-hidden={!label&&!children?true:undefined} style={{aspectRatio:`${w}/${h}`,backgroundImage:`url('/assets/owner-${file}-reference.png')`,backgroundSize:`${fullWidth/w*100}% ${fullHeight/h*100}%`,backgroundPosition:`${x/(fullWidth-w)*100}% ${y/(fullHeight-h)*100}%`}}>{children}</div>;
}
export function PageBanner({kind,title,description}){
 return <section className={`ow-banner ow-banner--${kind}`} aria-label={title}><ReferenceArt kind={kind}/><div className="ow-banner-copy"><h1>{title}</h1><p>{description}</p></div></section>;
}
const SPARK_MONTHS=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const shortDayLabel=iso=>{const [y,m,d]=iso.split('-').map(Number);return `${d} ${SPARK_MONTHS[(m||1)-1]||''}`;};
export function buildDateSeries(fromIso,toIso,rows,getDate,getVal=()=>1){
 if(!fromIso||!toIso||fromIso>toIso)return {values:[0],labels:['—']};
 const map=new Map();
 for(const r of rows||[]){const d=String(getDate(r)||'').slice(0,10);if(d>=fromIso&&d<=toIso)map.set(d,(map.get(d)||0)+Number(getVal(r)||0));}
 const days=[];
 for(let cur=new Date(fromIso+'T12:00:00Z'),end=new Date(toIso+'T12:00:00Z');cur<=end&&days.length<3660;cur.setUTCDate(cur.getUTCDate()+1)){
  const iso=cur.toISOString().slice(0,10);days.push({iso,val:map.get(iso)||0});
 }
 if(!days.length)return {values:[0],labels:['—']};
 if(days.length<=7)return {values:days.map(d=>d.val),labels:days.map(d=>shortDayLabel(d.iso))};
 const step=Math.ceil(days.length/7),values=[],labels=[];
 for(let i=0;i<days.length;i+=step){
  const chunk=days.slice(i,i+step);
  values.push(chunk.reduce((s,d)=>s+d.val,0));
  const a=chunk[0].iso,b=chunk.at(-1).iso;
  labels.push(a===b?shortDayLabel(a):`${shortDayLabel(a)}–${shortDayLabel(b)}`);
 }
 return {values,labels};
}
export function buildHourlySeries(rows,getTime,getVal=()=>1){
 const buckets=[0,0,0,0,0,0],labels=['00–03','04–07','08–11','12–15','16–19','20–23'];
 for(const r of rows||[]){const h=Math.min(23,Math.max(0,Number(String(getTime(r)||'12').slice(0,2))||12));buckets[Math.floor(h/4)]+=Number(getVal(r)||0);}
 return {values:buckets,labels};
}
export function buildMonthSeries(endIso,months,rows,getDate,getVal=()=>1,cumulative=false){
 const [y,m]=String(endIso||new Date().toISOString().slice(0,10)).slice(0,7).split('-').map(Number);
 const keys=[],labels=[],map=new Map();
 for(let i=months-1;i>=0;i--){
  const d=new Date(Date.UTC(y,(m||1)-1-i,1)),k=d.toISOString().slice(0,7);
  keys.push(k);labels.push(`${SPARK_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`);map.set(k,0);
 }
 let prior=0;
 for(const r of rows||[]){
  const k=String(getDate(r)||'').slice(0,7),v=Number(getVal(r)||0);
  if(map.has(k))map.set(k,map.get(k)+v);
  else if(cumulative&&k&&k<keys[0])prior+=v;
 }
 let acc=prior;
 const values=keys.map(k=>{const v=map.get(k)||0;if(!cumulative)return v;acc+=v;return acc;});
 return {values,labels};
}
export function MiniBars({values=[],labels=[],format,tone='blue'}){
 const [hover,setHover]=React.useState(null),gid=React.useId();
 const list=values.length?values:[0],min=Math.min(0,...list),max=Math.max(0,...list),span=Math.max(1,max-min),total=list.reduce((s,v)=>s+Math.abs(v),0);
 const w=76,h=34,pad=4;
 const pts=list.map((v,i)=>[list.length>1?pad+i/(list.length-1)*(w-pad*2):w/2,h-pad-((v-min)/span)*(h-pad*2)]);
 const baseY=h-pad-((0-min)/span)*(h-pad*2);
 const linePts=pts.map(p=>p.join(',')).join(' '),areaPts=`${pts[0][0]},${baseY} ${linePts} ${pts.at(-1)[0]},${baseY}`;
 const pct=hover!=null&&total?Math.round(Math.abs(list[hover])/total*100):0;
 return <div className={`ow-minibars ow-spark ow-tone-${tone}`}>
  <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
   <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--tone)" stopOpacity=".28"/><stop offset="100%" stopColor="var(--tone)" stopOpacity=".02"/></linearGradient></defs>
   <polygon points={areaPts} fill={`url(#${gid})`}/>
   <polyline points={linePts} fill="none" stroke="var(--tone)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
   {pts.map(([x,y],i)=><g key={i}><circle cx={x} cy={y} r={hover===i?3.5:i===pts.length-1?2.5:1.8} fill="var(--tone)"/><circle cx={x} cy={y} r={7} fill="transparent" tabIndex={0} role="button" aria-label={`${labels?.[i]?`${labels[i]}: `:''}${format?format(list[i]):list[i]}`} style={{cursor:'pointer'}} onMouseEnter={()=>setHover(i)} onMouseLeave={()=>setHover(null)} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)} onClick={()=>setHover(hover===i?null:i)}/></g>)}
  </svg>
  {hover!=null&&<span className="ow-spark-tooltip" role="tooltip">{labels?.[hover]?`${labels[hover]}: `:''}{format?format(list[hover]):list[hover]} ({pct}%)</span>}
 </div>;
}
export function Metric({label,value,icon:Icon,tone='blue',trend,caption='dari bulan sebelumnya',soft=false,values,labels,format,detail}){
 const Down=trend<0?ArrowDown:ArrowUp;
 const unfavorable=label.includes('Pengeluaran')?trend>0:trend<0;
 return <article className={`ow-metric ow-tone-${tone} ${soft?'is-soft':''}`}><span className="ow-metric-icon"><Icon size={31} strokeWidth={2.3}/></span><div className="ow-metric-copy"><span>{label}</span><strong className={typeof value==='string'&&value.length>17?'is-long':''}>{value}</strong>{trend!=null?<><b className={`ow-trend ${unfavorable?'is-cost':''}`}><Down size={15}/>{trend>0?'+':''}{trend}%</b><small>{caption}</small></>:<small className="ow-metric-detail">{detail}</small>}</div><MiniBars tone={tone} values={values} labels={labels} format={format}/></article>;
}
export function Panel({title,icon:Icon,action,children,className=''}){
 return <section className={`ow-panel ${className}`}><header className="ow-panel-head"><h2>{Icon&&<Icon size={24}/>}<span>{title}</span></h2>{action}</header>{children}</section>;
}
export function SearchField({label='Cari',placeholder='Cari...',value,onChange}){
 const id=useId();
 return <label className="ow-search" htmlFor={id}><Search size={18}/><input id={id} aria-label={label} value={value} onChange={onChange} placeholder={placeholder}/></label>;
}
export function Avatar({name,id=0,large=false}){return <span className={`ow-avatar ow-avatar--${id%6} ${large?'is-large':''}`}>{initials(name)}</span>;}
export function Category({value}){return <span className={`ow-category ${value==='Member'?'is-member':''}`}>{value}</span>;}
export function Pagination({page,total,size=10,onChange,label='pelanggan'}){
 const pages=Math.max(1,Math.ceil(total/size)),start=Math.max(1,Math.min(page-2,pages-4));
 return <footer className="ow-pagination"><span>{total?`Menampilkan ${(page-1)*size+1}–${Math.min(page*size,total)} dari ${total} ${label}`:`0 ${label}`}</span><nav aria-label={`Halaman ${label}`}><button aria-label="Halaman sebelumnya" disabled={page<=1} onClick={()=>onChange(page-1)}><ChevronLeft size={17}/></button>{Array.from({length:Math.min(5,pages)},(_,i)=>start+i).map(p=><button key={p} aria-label={`Halaman ${p}`} aria-current={p===page?'page':undefined} className={p===page?'is-active':''} onClick={()=>onChange(p)}>{p}</button>)}<button aria-label="Halaman berikutnya" disabled={page>=pages} onClick={()=>onChange(page+1)}><ChevronRight size={17}/></button></nav></footer>;
}
export function PrototypeFooter(){return <p className="ow-prototype-note">Syaqil Laundry · Panel Manajemen Owner</p>;}
