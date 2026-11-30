import React,{useEffect,useState} from 'react';
import {AlertTriangle,CheckCheck,ClipboardCheck,Download,FileText,MoreHorizontal,Plus,RefreshCw,Search,WalletCards,X,XCircle} from 'lucide-react';
import {Button,Drawer,EmptyState,Input,Modal,Select,Textarea} from './ui';
import {Metric,Pagination,PrototypeFooter,SearchField,buildDateSeries} from './OwnerComponents';
import {ManagementHeading,useDetailDrawer} from './ManagementUI';
import {dateLabel,money,phoneLabel} from './mockData';
import {effectiveCorrectionTotal} from './managementData';
import {exportExcel} from '../../src/referenceUtils';
import {ownerApi} from './api';

function CorrectionBadge({value}){const tone=value==='Pembatalan'||value==='Ditolak'?'red':value==='Diproses'||value==='Penyesuaian Harga'?'amber':value==='Selesai'?'green':'blue';return <span className={`mg-correction-badge is-${tone}`}>{value}</span>;}
function normalizeCorrection(r){
 const oldTotal=Number(r.before?.total??r.old_values?.total??0);
 const newTotal=r.after?.total??r.new_values?.total??(r.type==='Pembatalan'?0:oldTotal);
 const dt=r.requestedAt||r.date||'';
 return {
  ...r,
  status:r.status||'Selesai',
  phone:r.phone||'',
  requestedAt:dt,
  note:r.note||r.reason||'',
  decisionNote:r.decisionNote||(r.status==='Diproses'?'Menunggu keputusan Owner.':'Tercatat di basis data.'),
  before:r.before||{total:oldTotal,weight:r.old_values?.weight??0,price:r.old_values?.price??0,service:r.old_values?.service||r.old_values?.status||'-'},
  after:r.after||{total:Number(newTotal),weight:r.new_values?.weight??0,price:r.new_values?.price??0,service:r.new_values?.service||r.new_values?.status||'-'}
 };
}
function CorrectionDetail({record,onClose,onDecision}){
 const r=record;
 return <><ManagementHeading icon={RefreshCw} title="Detail Koreksi" action={<button className="ow-icon-button" aria-label="Tutup detail koreksi" onClick={onClose}><X size={18}/></button>}/><div className="mg-correction-id"><span><FileText size={23}/></span><div><small>No. Nota</small><strong>{r.number}</strong></div><CorrectionBadge value={r.status}/></div><section className="mg-detail-section"><h3>Informasi Transaksi</h3><dl>{[['Tanggal',r.date?`${dateLabel(r.date)}, ${r.date.slice(11,16)}`:'-'],['Pelanggan',r.customer],['No. HP',r.phone?phoneLabel(r.phone):'-']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section><section className="mg-detail-section"><h3>Detail Koreksi</h3><dl><div><dt>Jenis Koreksi</dt><dd><CorrectionBadge value={r.type}/></dd></div>{r.type==='Koreksi Layanan'?<><div><dt>Layanan Lama</dt><dd>{r.before.service}</dd></div><div><dt>Layanan Baru</dt><dd>{r.after.service}</dd></div></>:r.type==='Koreksi Berat'?<><div><dt>Berat Lama</dt><dd>{r.before.weight} kg</dd></div><div><dt>Berat Baru</dt><dd>{r.after.weight} kg</dd></div></>:r.type==='Penyesuaian Harga'?<><div><dt>Harga Lama</dt><dd>{money(r.before.price)} / kg</dd></div><div><dt>Harga Baru</dt><dd>{money(r.after.price)} / kg</dd></div></>:null}<div><dt>Alasan</dt><dd>{r.reason||'-'}</dd></div><div><dt>Diajukan Oleh</dt><dd>{r.actor}</dd></div><div><dt>Tanggal Koreksi</dt><dd>{r.requestedAt?`${dateLabel(r.requestedAt)}, ${r.requestedAt.slice(11,16)}`:'-'}</dd></div></dl></section><section className="mg-detail-section mg-correction-note"><h3>Catatan</h3><p>{r.note}</p></section>{r.status==='Diproses'?<div className="mg-form-actions"><Button variant="secondary" onClick={()=>onDecision(r,'reject')}>Tolak</Button><Button onClick={()=>onDecision(r,'approve')}>Setujui Koreksi</Button></div>:<div className="mg-decision-result"><CorrectionBadge value={r.status}/><p>{r.decisionNote}</p><small>Total setelah keputusan: <strong>{money(effectiveCorrectionTotal(r))}</strong></small></div>}</>;
}
export default function OwnerCorrections({corrections,setCorrections,receipts=[],setReceipts,services=[],notify,initialQuery=''}){
 const normalized=corrections.map(normalizeCorrection);
 const todayStr=new Date().toISOString().slice(0,10);
 const monthStart=todayStr.slice(0,7)+'-01';
 const [search,setSearch]=useState(initialQuery),[type,setType]=useState('all'),[status,setStatus]=useState('all'),[period,setPeriod]=useState('all'),[from,setFrom]=useState(monthStart),[to,setTo]=useState(todayStr),[page,setPage]=useState(1),[selectedId,setSelectedId]=useState(null),[checked,setChecked]=useState([]),[decision,setDecision]=useState(null),[note,setNote]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [creating,setCreating]=useState(false),[form,setForm]=useState({orderId:'',type:'Pembatalan',weight:'',price:'',total:'',serviceName:'',serviceId:'',reason:''}),[createError,setCreateError]=useState('');
 const drawer=useDetailDrawer();
 useEffect(()=>{setSearch(initialQuery);setPage(1);},[initialQuery]);
 const dateError=period==='custom'&&(!from||!to||from>to)?'Isi rentang tanggal yang valid. Tanggal akhir tidak boleh sebelum tanggal awal.':'';
 const start=period==='all'?'':period==='today'?todayStr:period==='month'?monthStart:from,end=period==='all'?'':period==='today'?todayStr:period==='month'?todayStr:to;
 const filtered=dateError?[]:normalized.filter(r=>[r.number,r.customer,r.reason].join(' ').toLowerCase().includes(search.trim().toLowerCase())&&(type==='all'||r.type===type)&&(status==='all'||r.status===status)&&(!start||(r.date||'').slice(0,10)>=start)&&(!end||(r.date||'').slice(0,10)<=end));
 const current=Math.min(page,Math.max(1,Math.ceil(filtered.length/8))),visible=filtered.slice((current-1)*8,current*8),selected=normalized.find(r=>r.id===selectedId),selectedRows=normalized.filter(r=>checked.includes(r.id));
 function choose(r){setSelectedId(r.id);if(drawer.small)drawer.setOpen(true);}
 function openDecision(record,action){setDecision({record,action});setNote('');setError('');}
 function openCreate(){
  const first=receipts[0];
  const firstItem=first?.items?.[0];
  setForm({orderId:first?String(first.id):'',type:'Pembatalan',weight:String(first?.weight||firstItem?.quantity||1),price:String(firstItem?.price||first?.total||0),total:String(first?.total||0),serviceName:firstItem?.service_name||first?.service||'',serviceId:'',reason:''});
  setCreateError('');setCreating(true);
 }
 function onSelectOrder(orderId){
  const rec=receipts.find(r=>String(r.id)===String(orderId));
  const item=rec?.items?.[0];
  setForm(f=>({...f,orderId,weight:String(rec?.weight||item?.quantity||1),price:String(item?.price||rec?.total||0),total:String(rec?.total||0),serviceName:item?.service_name||rec?.service||''}));
 }
 async function submitCreate(e){
  e.preventDefault();if(busy)return;
  const rec=receipts.find(r=>String(r.id)===String(form.orderId));
  if(!rec){setCreateError('Pilih nota transaksi terlebih dahulu.');return;}
  if(form.reason.trim().length<3){setCreateError('Alasan koreksi minimal 3 karakter.');return;}
  const firstItem=rec.items?.[0],baseWeight=Number(rec.weight||firstItem?.quantity||1)||1,basePrice=Number(firstItem?.price||Math.round(Number(rec.total||0)/baseWeight));
  let newValues=null;
  if(form.type==='Pembatalan'){
   newValues={status:'Dibatalkan',total:0,weight:0,price:0,service:rec.service};
  }else if(form.type==='Koreksi Berat'){
   const w=Number(form.weight);if(!Number.isFinite(w)||w<=0){setCreateError('Berat baru harus lebih dari 0.');return;}
   newValues={weight:w,price:basePrice,total:Math.round(w*basePrice),service:rec.service};
  }else if(form.type==='Penyesuaian Harga'){
   const t=Number(form.total);if(!Number.isFinite(t)||t<0){setCreateError('Total harga baru tidak valid.');return;}
   newValues={weight:baseWeight,price:Math.round(t/baseWeight),total:Math.round(t),service:rec.service};
  }else if(form.type==='Koreksi Layanan'){
   const svc=services.find(s=>String(s.id)===String(form.serviceId));
   const p=svc?Number(svc.price):Number(form.price||basePrice),sName=svc?svc.name:(form.serviceName.trim()||rec.service);
   newValues={weight:baseWeight,price:p,total:Math.round(baseWeight*p),service:sName,service_id:svc?.id||null};
  }
  setBusy(true);setCreateError('');
  try{
   const res=await ownerApi('/owner/corrections',{order_id:rec.id,type:form.type,reason:form.reason.trim(),new_values:newValues});
   setCorrections(rows=>[res.correction,...rows]);
   setSelectedId(res.correction.id);setCreating(false);
   notify('Pengajuan koreksi berhasil dicatat dan menunggu persetujuan.');
  }catch(err){setCreateError(err.message||'Gagal mengajukan koreksi.');}finally{setBusy(false);}
 }
 async function decide(e){
  e.preventDefault();if(busy)return;
  if(decision.action==='reject'&&note.trim().length<3){setError('Alasan penolakan minimal 3 karakter.');return;}
  setBusy(true);setError('');
  try{
   const res=await ownerApi(`/owner/corrections/${decision.record.id}/decide`,{action:decision.action,note:note.trim()});
   setCorrections(rows=>rows.map(r=>r.id===res.correction.id?res.correction:r));
   if(res.receipt&&setReceipts)setReceipts(rows=>rows.map(r=>r.id===res.receipt.id?res.receipt:r));
   setDecision(null);
   notify(`Koreksi ${res.correction.status==='Selesai'?'disetujui':'ditolak'}.`);
  }catch(err){setError(err.message||'Gagal memproses keputusan koreksi.');}finally{setBusy(false);}
 }
 function excel(){const rows=selectedRows.length?selectedRows:filtered;try{exportExcel('Koreksi-Transaksi-Owner',['No. Nota','Pelanggan','Tanggal','Jenis Koreksi','Alasan','Status','Total Awal','Total Usulan','Total Setelah Keputusan','Catatan Keputusan'],rows.map(r=>[r.number,r.customer,r.date,r.type,r.reason,r.status,r.before.total,r.after.total,effectiveCorrectionTotal(r),r.decisionNote]));notify(`${rows.length} koreksi diekspor ke Excel.`);}catch{notify('Ekspor belum berhasil. Silakan coba lagi.');}}
 const detail=selected?<CorrectionDetail record={selected} onClose={()=>{setSelectedId(null);drawer.setOpen(false);}} onDecision={openDecision}/>:<EmptyState icon={Search} title="Pilih transaksi" description="Pilih nomor nota untuk melihat rincian koreksi."/>;
 const reset=()=>{setSearch('');setType('all');setStatus('all');setPeriod('all');setPage(1);};
 const chosenOrder=receipts.find(r=>String(r.id)===String(form.orderId));
 const receiptDates=receipts.map(r=>r.date).filter(Boolean).sort();
 const txSpark=buildDateSeries(receiptDates[0]||monthStart,receiptDates.at(-1)||todayStr,receipts,r=>r.date);
 const corrTypes=['Koreksi Berat','Penyesuaian Harga','Koreksi Layanan','Pembatalan'];
 const corrSpark={values:corrTypes.map(t=>normalized.filter(r=>r.type===t&&r.status==='Selesai').length),labels:corrTypes};
 const cancelStatuses=['Selesai','Diproses','Ditolak'],cancelSpark={values:cancelStatuses.map(st=>normalized.filter(r=>r.type==='Pembatalan'&&r.status===st).length),labels:cancelStatuses};
 const pendingSpark={values:corrTypes.map(t=>normalized.filter(r=>r.status==='Diproses'&&r.type===t).length),labels:corrTypes};
 return <div className="ow-page mg-corrections"><header className="mg-page-title"><div><h1>Koreksi Transaksi</h1><p>Kelola koreksi, pembatalan, atau penyesuaian transaksi.</p></div><div style={{display:'flex',gap:'10px',flexWrap:'wrap'}}><Button variant="secondary" icon={Download} onClick={excel} disabled={!filtered.length&&!checked.length}>Export Excel{checked.length?` (${checked.length})`:''}</Button><Button icon={Plus} onClick={openCreate} disabled={!receipts.length}>Ajukan Koreksi</Button></div></header><div className="ow-metrics"><Metric label="Total Transaksi" value={receipts.length} icon={ClipboardCheck} detail="tercatat" values={txSpark.values} labels={txSpark.labels} soft/><Metric label="Dikoreksi" value={normalized.filter(r=>r.type!=='Pembatalan'&&r.status==='Selesai').length} icon={CheckCheck} tone="green" detail="disetujui" values={corrSpark.values} labels={corrSpark.labels} soft/><Metric label="Dibatalkan" value={normalized.filter(r=>r.type==='Pembatalan'&&r.status==='Selesai').length} icon={XCircle} tone="orange" detail="disetujui" values={cancelSpark.values} labels={cancelSpark.labels} soft/><Metric label="Menunggu Keputusan" value={normalized.filter(r=>r.status==='Diproses').length} icon={WalletCards} tone="purple" detail="diproses" values={pendingSpark.values} labels={pendingSpark.labels} soft/></div><div className={`mg-correction-workspace ${!selected?'without-detail':''}`}><div className="mg-correction-main"><div className="mg-correction-filters"><select aria-label="Periode koreksi" value={period} onChange={e=>{setPeriod(e.target.value);setPage(1);}}><option value="all">Semua tanggal</option><option value="month">Bulan ini</option><option value="today">Hari ini</option><option value="custom">Pilih rentang tanggal</option></select><select aria-label="Jenis koreksi" value={type} onChange={e=>{setType(e.target.value);setPage(1);}}><option value="all">Semua Jenis</option>{['Pembatalan','Koreksi Berat','Penyesuaian Harga','Koreksi Layanan'].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Status koreksi" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="all">Semua Status</option>{['Selesai','Diproses','Ditolak'].map(v=><option key={v}>{v}</option>)}</select><SearchField label="Cari koreksi" placeholder="Cari nomor nota, nama pelanggan..." value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></div>{period==='custom'&&<div className="mg-custom-dates"><Input label="Tanggal Awal" type="date" value={from} onChange={e=>setFrom(e.target.value)}/><Input label="Tanggal Akhir" type="date" value={to} onChange={e=>setTo(e.target.value)}/></div>}{dateError&&<p className="ow-error" role="alert">{dateError}</p>}<section className="ow-panel mg-correction-list" aria-label="Daftar koreksi transaksi">{checked.length>0&&<div className="mg-selection">{checked.length} dipilih <button className="ow-text-link" onClick={()=>setChecked([])}>Batal pilih</button></div>}<div className="ow-table-scroll"><table className="ow-table mg-correction-table"><thead><tr><th><input type="checkbox" aria-label="Pilih semua koreksi di halaman ini" checked={visible.length>0&&visible.every(r=>checked.includes(r.id))} onChange={e=>setChecked(e.target.checked?[...new Set([...checked,...visible.map(r=>r.id)])]:checked.filter(id=>!visible.some(r=>r.id===id)))}/></th>{['No. Nota','Pelanggan','Tanggal','Jenis Koreksi','Keterangan','Status','Aksi'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.id} className={r.id===selectedId?'is-selected':''}><td><input type="checkbox" aria-label={`Pilih ${r.number}`} checked={checked.includes(r.id)} onChange={e=>setChecked(e.target.checked?[...checked,r.id]:checked.filter(id=>id!==r.id))}/></td><td><button className="ow-table-link" onClick={()=>choose(r)}>{r.number}</button></td><td>{r.customer}</td><td>{dateLabel(r.date)}<br/>{(r.date||'').slice(11,16)}</td><td><CorrectionBadge value={r.type}/></td><td>{r.reason}</td><td><CorrectionBadge value={r.status}/></td><td><button className="ow-icon-button" aria-label={`Detail koreksi ${r.customer}`} onClick={()=>choose(r)}><MoreHorizontal size={20}/></button></td></tr>)}</tbody></table>{!filtered.length&&<EmptyState title={dateError?'Periksa rentang tanggal':'Transaksi tidak ditemukan'} description={dateError||'Belum ada koreksi atau coba filter lain.'} action={<Button variant="secondary" onClick={reset}>Reset Filter</Button>}/>}</div><Pagination page={current} total={filtered.length} size={8} onChange={setPage} label="transaksi"/></section></div>{!drawer.small&&selected&&<aside className="ow-panel mg-correction-detail">{detail}</aside>}</div><PrototypeFooter/>{drawer.small&&<Drawer open={drawer.open} onClose={()=>drawer.setOpen(false)} title="Koreksi Transaksi">{detail}</Drawer>}
 <Modal open={creating} onClose={()=>setCreating(false)} title="Ajukan Koreksi Transaksi" description="Koreksi baru dicatat dalam status Diproses hingga disetujui atau ditolak.">
  <form className="ow-form" onSubmit={submitCreate} noValidate>
   <Select label="Pilih Nota Transaksi" value={form.orderId} onChange={e=>onSelectOrder(e.target.value)} options={receipts.slice(0,100).map(r=>({value:String(r.id),label:`${r.number} · ${r.customer} (${money(r.total)})`}))}/>
   <Select label="Jenis Koreksi" value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value}))} options={['Pembatalan','Koreksi Berat','Penyesuaian Harga','Koreksi Layanan'].map(v=>({value:v,label:v}))}/>
   {chosenOrder&&<div className="mg-warning"><AlertTriangle size={18}/><p>Nilai awal: {chosenOrder.service} · {chosenOrder.weight} kg · <strong>{money(chosenOrder.total)}</strong></p></div>}
   {form.type==='Koreksi Berat'&&<Input label="Berat Baru (kg)" type="number" step="0.1" min="0.1" value={form.weight} onChange={e=>setForm(f=>({...f,weight:e.target.value}))}/>}
   {form.type==='Penyesuaian Harga'&&<Input label="Total Tagihan Baru (Rp)" type="number" min="0" step="1" value={form.total} onChange={e=>setForm(f=>({...f,total:e.target.value}))}/>}
   {form.type==='Koreksi Layanan'&&<Select label="Layanan Baru" value={form.serviceId} onChange={e=>setForm(f=>({...f,serviceId:e.target.value}))} options={[{value:'',label:'Pilih layanan pengganti'},...services.filter(s=>s.active).map(s=>({value:String(s.id),label:`${s.name} (${money(s.price)}/${s.unit})`}))]}/>}
   <Textarea label="Alasan Koreksi *" value={form.reason} onChange={e=>{setForm(f=>({...f,reason:e.target.value}));setCreateError('');}} error={createError} rows={3} maxLength={300} placeholder="Jelaskan alasan koreksi transaksi..."/>
   <div className="mg-form-actions"><Button type="button" variant="secondary" onClick={()=>setCreating(false)}>Batal</Button><Button type="submit" loading={busy}>Kirim Pengajuan</Button></div>
  </form>
 </Modal>
 <Modal open={!!decision} onClose={()=>setDecision(null)} title={decision?.action==='approve'?'Setujui koreksi transaksi?':'Tolak koreksi transaksi?'} description={decision?.record.number}>{decision&&<form className="ow-form" onSubmit={decide} noValidate><div className="mg-warning"><AlertTriangle size={22}/><p>Perubahan transaksi akan memengaruhi analytics dan laporan keuangan.</p></div><dl className="mg-decision-summary"><div><dt>Total sebelum koreksi</dt><dd>{money(decision.record.before.total)}</dd></div><div><dt>{decision.action==='approve'?'Total setelah disetujui':'Total dipertahankan'}</dt><dd>{money(decision.action==='approve'?decision.record.after.total:decision.record.before.total)}</dd></div></dl><Textarea label={decision.action==='approve'?'Catatan Persetujuan (opsional)':'Alasan Penolakan *'} value={note} onChange={e=>setNote(e.target.value)} error={error} rows={3} maxLength={300}/><div className="mg-form-actions"><Button type="button" variant="secondary" onClick={()=>setDecision(null)}>Batal</Button><Button type="submit" loading={busy}>{decision.action==='approve'?'Ya, Setujui Koreksi':'Ya, Tolak Koreksi'}</Button></div></form>}</Modal></div>;
}
