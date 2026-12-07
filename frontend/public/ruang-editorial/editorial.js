const formats = [
    {
        name: 'Research Paper',
        code: 'RP',
        color: '#2d7176',
        light: '#e5f0ee',
        size: 'Cover A4',
        sections: [
            'Abstrak',
            'Pertanyaan riset',
            'Metode',
            'Temuan dan pembahasan',
            'Kesimpulan',
            'Daftar pustaka'
        ]
    },
    {
        name: 'Policy Brief',
        code: 'PB',
        color: '#a36845',
        light: '#f6ece3',
        size: 'Cover A4',
        sections: [
            'Ringkasan eksekutif',
            'Masalah kebijakan',
            'Bukti dan opsi',
            'Rekomendasi',
            'Sumber'
        ]
    },
    {
        name: 'Working Paper',
        code: 'WP',
        color: '#5b7199',
        light: '#eaf0f7',
        size: 'Cover A4',
        sections: [
            'Abstrak',
            'Kerangka analisis',
            'Metode',
            'Temuan sementara',
            'Agenda riset',
            'Referensi'
        ]
    },
    {
        name: 'Perspective',
        code: 'PS',
        color: '#738367',
        light: '#eaf0e6',
        size: 'Feed 4:5 · 1080 × 1350',
        sections: [
            'Judul sampul',
            'Konteks',
            'Argumen utama',
            'Implikasi',
            'Penutup dan sumber'
        ]
    },
    {
        name: 'Editorial Note',
        code: 'EN',
        color: '#a46874',
        light: '#f6e9ec',
        size: 'Esai editorial',
        sections: [
            'Pembuka redaksi',
            'Sikap editorial',
            'Penutup redaksi'
        ]
    },
    {
        name: 'Manara Journal',
        code: 'MJ',
        color: '#51596e',
        light: '#eaeaf0',
        size: 'Edisi jurnal',
        sections: [
            'Volume dan nomor',
            'Pengantar editor',
            'Daftar isi',
            'Artikel',
            'Informasi penerbitan'
        ]
    }
];
const stages = [
    'Penentuan topik',
    'Penyusunan outline',
    'Pengumpulan sumber',
    'Analisis',
    'Drafting',
    'Peer-review',
    'Proofreading',
    'Sitasi',
    'Desain',
    'Publikasi'
];
const checks = [
    'Pertanyaan dan argumen utama sudah jelas',
    'Metode atau dasar analisis sudah diperiksa',
    'Klaim utama terlacak ke sumber',
    'Kutipan dan halaman telah dicocokkan',
    'Daftar pustaka sesuai dengan sitasi dalam teks',
    'Bahasa, tata letak, dan kredit penulis sudah diperiksa'
];
const departments = [
    'Law & Public Policy',
    'Human & Ecology',
    'Economic Discourse',
    'Politic & Social Discourse',
    'Media Studies',
    'Sekretariat'
];
const roles = [
    'Penulis',
    'Peneliti',
    'Reviewer',
    'Editor',
    'Desainer'
];
const formatKeys = ['RESEARCH_PAPER', 'POLICY_BRIEF', 'WORKING_PAPER', 'PERSPECTIVE', 'EDITORIAL_NOTE', 'JOURNAL'];
function templateText(format) {
    return formats[format].sections.map((s)=>s + '\n').join('\n');
}
function readiness(m) {
    return Math.round(m.quality.filter(Boolean).length / 6 * 100);
}
function ready(m) {
    return m.stage >= 8 && m.quality.every(Boolean) && m.reviews.at(-1)?.decision === 'Disetujui' && !m.published;
}
function status(m) {
    return m.published ? 'Terbit' : ready(m) ? 'Siap terbit' : m.reviews.at(-1)?.decision === 'Perlu revisi' ? 'Perlu revisi' : stages[m.stage];
}
function current(entries, kind) {
    const latest = new Map();
    for (const e of entries)if (e.kind === kind && e.version > (latest.get(e.entity)?.version || 0)) latest.set(e.entity, e);
    return Array.from(latest.values(), (e)=>e.payload);
}
function latestVersion(entries, kind, id) {
    return Math.max(0, ...entries.filter((e)=>e.kind === kind && e.entity === id).map((e)=>e.version));
}
function localDay() {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Jakarta'
    }).format(new Date());
}
function labelDate(date, full = false) {
    if (!date) return 'Belum dijadwalkan';
    return new Date(date.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('id-ID', {
        day: 'numeric',
        month: full ? 'long' : 'short',
        ...full ? {
            year: 'numeric'
        } : {}
    });
}
function monthName(month) {
    return new Date(month + '-15T12:00:00Z').toLocaleDateString('id-ID', {
        month: 'long',
        year: 'numeric'
    });
}
function initials(name) {
    return name.split(/\s+/).filter(Boolean).map((n)=>n[0]).slice(0, 2).join('').toUpperCase();
}

const icons={
 grid:'<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
 files:'<path d="M8 3h8l4 4v13H8zM16 3v5h4M4 7v15h12"/>',file:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"/>',flow:'<rect x="3" y="3" width="7" height="5" rx="1"/><rect x="14" y="16" width="7" height="5" rx="1"/><path d="M6.5 8v8a2 2 0 0 0 2 2h5.5M10 5.5h5a2 2 0 0 1 2 2V12"/>',
 book:'<path d="M12 5C8 3 5 3 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-6-1-10 1Zm0 0v15"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2"/>',
 users:'<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2M16 5a3 3 0 0 1 0 6m2 3c3 1 4 3 4 6"/>',
 layers:'<path d="m12 3 10 5-10 5L2 8zm-9 10 9 5 9-5m-18 5 9 5 9-5"/>',history:'<path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',down:'<path d="m6 9 6 6 6-6"/>',right:'<path d="m9 5 7 7-7 7"/>',left:'<path d="m15 5-7 7 7 7"/>',arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',up:'<path d="M6 18 18 6M7 6h11v11"/>',
 panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',check:'<path d="m5 12 4 4L19 6"/>',checkcircle:'<circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/>',
 review:'<path d="M4 3h16v13H10l-5 5v-5H3V3zM7 8h9m-9 4h6"/>',target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',warn:'<path d="m12 3 10 18H2zM12 9v5m0 3v.1"/>',
 filter:'<path d="M3 6h18M6 12h12m-9 6h6"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',menu:'<path d="M3 5h18M3 12h18M3 19h18"/>',edit:'<path d="m4 16-1 5 5-1L21 7l-4-4zM14 6l4 4"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
 dot:'<circle cx="12" cy="12" r="4"/>',bell:'<path d="M5 16h14l-2-3V9a5 5 0 0 0-10 0v4zM10 19a2 2 0 0 0 4 0"/>',flag:'<path d="M5 21V4c5-4 9 5 15 0v10c-6 5-10-4-15 0"/>',link:'<path d="m9 15 6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2"/>',brief:'<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12c4 3 14 3 18 0"/>',eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'
};
function ic(name,size=18){return '<svg aria-hidden="true" class="icon" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||'')+'</svg>';}
const lighthouse='<svg viewBox="0 0 58 58" width="44" height="44" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="m21 43 3-21h10l3 21M19 45h20m-23 4h26M23 22h12m-11-2v-7h9v7m-12-7 7-6 7 6zM28 8V5m0 9v5m-1 23v-6h5v6M8 12l11 3m-13 4h12m-9 7 9-4m21-7 11-3m-11 7h13m-12 3 10 4"/></g></svg>';
function art(n){
 let lines='';
 const path=(d,opacity=0.8,width=0.85)=>'<path d="'+d+'" opacity="'+opacity+'" stroke-width="'+width+'"/>';
 if(n===0){for(let k=0;k<30;k++){let d='';for(let i=0;i<=200;i+=2){let y=60+k*2.5-32*Math.exp(-((i-68-k*.85)**2)/900)-18*Math.exp(-((i-156+k*.6)**2)/360);d+=(i?'L':'M')+i+' '+y.toFixed(2)+' ';}lines+=path(d,.75);}}
 if(n===1){for(let i=0;i<34;i++){let r=9+i*3.4;lines+=path('M'+(119-r)+' 127v-35a'+r+' '+r+' 0 0 1 '+(r*2)+' 0v35',.8);}}
 if(n===2){for(let i=-32;i<32;i++){let d='';for(let x=0;x<=200;x+=3){let y=80+i*3+19*Math.sin((x+i*.9)/29)-.2*x;d+=(x?'L':'M')+x+' '+y.toFixed(1)+' ';}lines+=path(d,.65,.7);}}
 if(n===3){for(let i=0;i<42;i++){let a=i*Math.PI/21;lines+=path('M'+(100+69*Math.cos(a))+' '+(76+49*Math.sin(a))+' Q'+(34+34*Math.cos(a))+' '+(24+43*Math.sin(a))+' '+(100+64*Math.cos(a+1.8))+' '+(76+47*Math.sin(a+1.8)),.8,.9);}}
 if(n===4){for(let i=0;i<42;i++){let a=i/41;lines+=path('M100 121 Q'+(88-134*a)+' '+(36+22*a)+' '+(98-105*a)+' '+(25+60*a)+' Q79 67 100 121 M100 121 Q'+(114+111*a)+' '+(29+29*a)+' '+(102+105*a)+' '+(26+55*a)+' Q121 66 100 121',.65,.75);}}
 if(n===5){for(let i=0;i<34;i++){let k=i*3;lines+=path('M'+(12+k)+' 120V'+(47+k*.42)+'l42 -32 55 29v95M'+(54+k)+' '+(15+k*.42)+'v109',.7,.85);}}
 return '<svg class="cover-art" viewBox="0 0 200 120" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor">'+lines+'</svg>';
}

const qs=(s,e=document)=>e.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const el=(s)=>document.getElementById(s);
const uid=()=>crypto.randomUUID();
const now=localDay();
const root=el('app'),dialog=el('dialog'),pop=el('toast');
let entries=[], page='Dasbor',period=now.slice(0,7),cal=period,menu=false,detail=null,detailTab='Ringkasan',modal='',modalId='',base=0,editRecord=null,saving=false;
let fmt=-1,stageFilter='',query='',tableLimit=20,deptFilter='',special='',calDay='',historyKind='',selectedVersion=null;

let bridge, publications = [], profiles = [], actor = '', writer = true;
let refreshing = false;
let lastLoad = 0;
async function fresh() {
  const request = ++lastLoad;
  const data = await bridge.load();
  if (request !== lastLoad) return;
  entries = data.entries;
  publications = data.publications;
  profiles = data.members;
  actor = data.actor;
  writer = data.writer;
}
function list(kind) {
  const saved = new Map(current(entries, kind).map(item => [item.id, item]));
  if (kind === 'manuscript') return publications.map(pub => {
    const progress = saved.get(pub.id);
    if (!progress) return pub;
    return { ...pub, ...progress, title: pub.title, format: pub.format, published: pub.published,
      publishedOn: pub.publishedOn, stage: pub.published ? 9 : progress.stage };
  });
  if (kind === 'member') {
    for (const person of profiles) if (!saved.has(person.id)) saved.set(person.id, person);
  }
  return [...saved.values()];
}
function inPeriod(m) {
  return m.published ? (m.publishedOn || '').startsWith(period) : !m.due || m.due.startsWith(period);
}

const entity=(k,id)=>list(k).find(x=>x.id===id);
const ver=(k,id)=>latestVersion(entries,k,id);
const people=()=>list('member');
const person=id=>entity('member',id)||{name:'Belum ditugaskan',color:'#69828a',dept:'',capacity:1};
const monthList=()=>list('manuscript').filter(inPeriod);
const otherMonth=(m,n)=>{const d=new Date(m+'-15T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
const allMonths=()=>[...new Set([now.slice(0,7),period,otherMonth(period,-1),otherMonth(period,1),...list('manuscript').flatMap(m=>[m.due,m.publishedOn].filter(Boolean).map(d=>d.slice(0,7))),...list('target').map(t=>t.id)])].sort();
const btn=(a,t,cl='btn',id='')=>'<button class="'+cl+'" data-a="'+a+'" data-id="'+esc(id)+'">'+t+'</button>';
const opt=(v,label,sel)=>'<option value="'+esc(v)+'"'+(String(v)===String(sel)?' selected':'')+'>'+esc(label)+'</option>';
const tag=(m)=>{const val=status(m);let color=m.published||ready(m)?'green':m.stage===5||val==='Perlu revisi'?'amber':m.stage>5?'violet':m.stage<4?'blue':'steel';return '<span class="tag '+color+'"><i></i>'+esc(val)+'</span>';};
const avatar=(id)=>'<span class="avatar" style="--av:'+person(id).color+'" title="'+esc(person(id).name)+'">'+esc(initials(person(id).name))+'</span>';
const fchip=(n)=>'<span class="fchip" style="--fc:'+formats[n].color+';--fl:'+formats[n].light+'">'+formats[n].code+'</span>';
const lineHeading=(title,icon,more,action)=>'<div class="section-head"><h2>'+(icon?ic(icon):'')+title+'</h2>'+(more?btn(action,more+' '+ic('arrow',14),'link-btn'):'')+'</div>';
const empty=t=>'<div class="empty">'+ic('book',24)+'<p>'+esc(t)+'</p></div>';
let toastTimer;function toast(t){pop.textContent=t;pop.classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>pop.classList.remove('on'),4800);}
const navs=[['RUANG KERJA',[['Dasbor','grid'],['Katalog Naskah','files'],['Tracker Riset','flow'],['Kalender Editorial','calendar']]],['PERPUSTAKAAN',[['Katalog Sumber','book'],['Template Publikasi','layers']]],['ORGANISASI',[['Kontribusi Anggota','users'],['Riwayat Perubahan','history']]]];
const pageInfo={
 'Dasbor':['Dasbor Editorial','Pantau siklus riset dan publikasi Manara Institute.'],
 'Katalog Naskah':['Katalog Naskah','Telusuri naskah, penanggung jawab, dan kesiapan publikasi.'],
 'Tracker Riset':['Tracker Riset','Ikuti perpindahan naskah di setiap tahapan riset.'],
 'Kalender Editorial':['Kalender Editorial','Atur jadwal terbit dan tenggat naskah.'],
 'Katalog Sumber':['Katalog Sumber','Kelola referensi dan catat hasil verifikasi sumber.'],
 'Template Publikasi':['Template Publikasi','Pilih struktur dan desain yang sesuai dengan format publikasi.'],
 'Kontribusi Anggota':['Kontribusi Anggota','Pantau penugasan dan kapasitas anggota lintas departemen.'],
 'Riwayat Perubahan':['Riwayat Perubahan','Buka kembali versi naskah, metadata, dan catatan sebelumnya.']
};
function view(p){page=p;fmt=-1;stageFilter='';deptFilter='';query='';tableLimit=20;special='';calDay='';menu=false;window.scrollTo(0,0);render();}
function wrapper(){return '<div class="shell"><aside class="side '+(menu?'opened':'')+'"><div class="brand">'+lighthouse+'<div><strong>Manara</strong><small>INSTITUTE</small></div></div><div class="workspace"><span class="wicon">'+ic('brief',18)+'</span><div><b>Ruang Editorial</b><small>Manara Institute</small></div></div><nav>'+navs.map(([heading,links])=>'<div class="nav-group"><h3>'+heading+'</h3>'+links.map(([n,i])=>btn('nav',ic(i,18)+'<span>'+n+'</span>','nav-item '+(page===n?'sel':''),n)).join('')+'</div>').join('')+'</nav><div class="side-bottom"><span class="user-square">'+esc(initials(actor))+'</span><div><b>'+esc(actor)+'</b><small>Ruang kerja institusi</small></div></div></aside>'+(menu?'<button class="scrim" aria-label="Tutup navigasi" data-a="menu"></button>':'')+'<main><header class="top"><div class="crumb">'+btn('menu',ic('menu'),'icon-btn mobile','')+ic('panel',16)+'<span>Ruang Kerja</span><i>/</i><b>'+page+'</b></div><div class="top-right"><span class="today">'+ic('calendar',15)+new Date(now+'T12:00:00').toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'})+'</span><span class="top-div"></span><span class="top-avatar" title="'+esc(actor)+'">'+esc(initials(actor))+'</span></div></header><div class="content"><div class="hero"><div><div class="eyebrow"><i></i> SEKRETARIAT MANARA</div><h1>'+pageInfo[page][0]+'</h1><p>'+pageInfo[page][1]+'</p></div><div class="hero-actions">'+actions()+'</div></div><div id="area"></div><footer>Manara Institute <span>·</span> Ruang Editorial <span>·</span> Tersimpan di server Manara</footer></div></main></div>';}
function periodPicker(){return '<label class="period">'+ic('calendar',15)+'<select aria-label="Periode dasbor" id="period">'+allMonths().map(m=>opt(m,monthName(m),period)).join('')+'</select>'+ic('down',13)+'</label>';}
function actions(){if(page==='Dasbor')return periodPicker()+btn('new',ic('plus',16)+'Naskah Baru','btn primary');if(['Katalog Naskah','Tracker Riset','Kalender Editorial'].includes(page))return btn('new',ic('plus',16)+'Naskah Baru','btn primary');if(page==='Katalog Sumber'&&!writer)return btn('source-new',ic('plus',16)+'Tambah Sumber','btn primary');if(page==='Kontribusi Anggota'&&!writer)return btn('member-new',ic('plus',16)+'Tambah Anggota','btn primary');return '';}
function render(){root.innerHTML=wrapper();renderArea();}
function renderArea(){const pages={'Dasbor':dashboard,'Katalog Naskah':catalog,'Tracker Riset':tracker,'Kalender Editorial':calendar,'Katalog Sumber':sourceList,'Template Publikasi':templates,'Kontribusi Anggota':members,'Riwayat Perubahan':historyPage};el('area').innerHTML=pages[page]();}
function cover(i,big=false){const f=formats[i],words=f.name.split(' ');return '<div class="cover c'+i+(big?' big':'')+'" style="--cover:'+f.color+'"><div class="cover-top"><span class="mini-mark">✳</span> MANARA INSTITUTE</div><strong>'+words.map(esc).join('<br>')+'</strong>'+art(i)+'<span class="folio">'+f.code+' / MI</span></div>';}
function gridCovers(forTemplates=false){const ms=monthList();return '<div class="covers">'+formats.map((f,i)=>'<button class="book-card" data-a="'+(forTemplates?'template':'format')+'" data-id="'+i+'">'+cover(i)+'<span class="book-foot"><span>'+(forTemplates?f.size:ms.filter(m=>m.format===i).length+' naskah')+'</span>'+ic('up',13)+'</span></button>').join('')+'</div>';}
function dashboard(){
 const ms=monthList(),active=ms.filter(m=>!m.published),review=active.filter(m=>m.stage===5),publish=ms.filter(m=>m.published).length,target=entity('target',period)?.amount||0,rdy=active.filter(ready);
 const stats=[['files','Naskah Aktif',active.length,'Sedang dikerjakan','teal','active'],['review','Dalam Review',review.length,'Pada tahap peer-review','amber','review'],['checkcircle','Siap Terbit',rdy.length,'Lolos pemeriksaan akhir','green','ready'],['target','Target Publikasi',publish+'<small> / '+(target||'—')+'</small>','Terbit pada periode ini','purple','target']];
 return '<div class="stats">'+stats.map(([i,n,v,desc,t,a])=>'<button class="stat '+t+'" data-a="stat" data-id="'+a+'"><div class="stat-top"><span class="stat-ico">'+ic(i,17)+'</span><span>'+n+'</span></div><div class="stat-num">'+v+(a==='target'?'<span class="goalpct">'+(target?Math.round(publish/target*100):0)+'%</span>':'')+'</div>'+(a==='target'?'<div class="goalbar"><i style="width:'+(target?Math.min(100,100*publish/target):0)+'%"></i></div>':'<small>'+desc+'</small>')+'</button>').join('')+'</div>'+
 '<section class="format-section"><div class="section-head"><h2>Format Publikasi</h2>'+btn('nav','Lihat template '+ic('arrow',14),'link-btn','Template Publikasi')+'</div>'+gridCovers()+'</section>'+
 '<div class="lower"><section class="panel pipeline"><div class="panel-title"><div class="heading-wrap"><h2>Pipeline Naskah</h2><span class="number-badge">'+active.length+'</span></div>'+btn('all-pipeline','Lihat semua '+ic('arrow',14),'link-btn')+'</div>'+table(active.slice(0,5),true)+'</section>'+attention(active)+'</div>'+
 '<div class="lower second"><section class="panel">'+lineHeading('Kapasitas Tim','users','Lihat anggota','to-members')+capacityRows(active)+'</section><section class="panel">'+lineHeading('Agenda Terbit','calendar','Kalender','to-calendar')+ms.filter(m=>!m.published&&m.due).sort((a,b)=>a.due.localeCompare(b.due)).slice(0,3).map(m=>'<button class="agenda" data-a="open" data-id="'+m.id+'"><span>'+labelDate(m.due)+'</span><b>'+esc(m.title)+'</b></button>').join('')+'</section></div>';
}
function attention(active){
 const rev=active.filter(m=>m.reviews.at(-1)?.decision==='Perlu revisi'),cite=active.filter(m=>m.stage===7&&(!m.quality[3]||!m.quality[4])),late=active.filter(m=>m.due&&m.due<=now&&!ready(m));
 const alerts=[['review','Revisi reviewer',rev,'Menunggu tindak lanjut','rose','revisions'],['link','Kelengkapan sitasi',cite,'Perlu pemeriksaan sumber','amber','citation'],['clock','Tenggat terdekat',late,'Jatuh tempo atau terlewat','blue','due']];
 return '<section class="panel attention"><div class="panel-title"><h2>Perlu Perhatian</h2><span class="signal"></span></div>'+alerts.map(([i,t,a,d,c,s])=>'<button class="alert-row" data-a="alert" data-id="'+s+'"><span class="alert-ico '+c+'">'+ic(i,17)+'</span><span><b>'+t+'</b><small>'+d+'</small></span><em>'+a.length+'</em></button>').join('')+'<div class="alert-foot">'+ic('flow',14)+' '+(active.length?'Tahap terpadat: <b>'+esc(stages[stages.map((_,i)=>active.filter(m=>m.stage===i).length).reduce((b,x,i,a)=>x>a[b]?i:b,0)])+'</b>':'Belum ada naskah aktif')+'</div></section>';
}
function table(ms,compact=false){if(!ms.length)return empty('Belum ada naskah yang sesuai.');return '<div class="table-scroll"><table class="'+(compact?'compact':'')+'"><thead><tr><th>Naskah</th><th>Tahap</th>'+(compact?'':'<th>Departemen</th><th>Tenggat</th><th>Versi</th>')+'<th>'+(compact?'PIC':'Penulis')+'</th></tr></thead><tbody>'+ms.map(m=>'<tr><td><button class="titlecell" data-a="open" data-id="'+m.id+'">'+fchip(m.format)+'<span><strong>'+esc(m.title)+'</strong><small>'+formats[m.format].name+'</small></span></button></td><td>'+tag(m)+'</td>'+(compact?'':'<td>'+esc(m.dept)+'</td><td>'+labelDate(m.due)+'</td><td>v'+ver('manuscript',m.id)+'</td>')+'<td>'+avatar(m.lead)+(compact?'':'<small class="author-name">'+esc(person(m.lead).name)+'</small>')+'</td></tr>').join('')+'</tbody></table></div>';}
function filterList(ms){return ms.filter(m=>(fmt<0||m.format===fmt)&&(!stageFilter||String(m.stage)===stageFilter)&&(!deptFilter||m.dept===deptFilter)&&(!query||(m.title+' '+person(m.lead).name).toLowerCase().includes(query.toLowerCase()))&&(!special||inPeriod(m)&&({all:true,active:!m.published,review:m.stage===5&&!m.published,ready:ready(m),revisions:!m.published&&m.reviews.at(-1)?.decision==='Perlu revisi',citation:!m.published&&m.stage===7&&(!m.quality[3]||!m.quality[4]),due:!m.published&&m.due&&m.due<=now&&!ready(m)})[special]));}
function filters(){return '<div class="filters"><label class="search">'+ic('search',16)+'<input id="search" placeholder="Cari naskah atau penulis" value="'+esc(query)+'"></label><select id="fmt" aria-label="Format publikasi">'+opt(-1,'Semua format',fmt)+formats.map((f,i)=>opt(i,f.name,fmt)).join('')+'</select><select id="stageFilter" aria-label="Tahapan">'+opt('','Semua tahap',stageFilter)+stages.map((s,i)=>opt(i,s,stageFilter)).join('')+'</select><select id="deptFilter" aria-label="Departemen">'+opt('','Semua departemen',deptFilter)+departments.map(d=>opt(d,d,deptFilter)).join('')+'</select></div>';}
function catalog(){const ms=filterList(list('manuscript'));return '<section class="panel">'+filters()+(special?'<div class="scope">'+monthName(period)+' · '+({all:'Semua naskah',active:'Naskah aktif',review:'Dalam review',ready:'Siap terbit',revisions:'Revisi reviewer',citation:'Kelengkapan sitasi',due:'Tenggat terdekat'})[special]+' '+btn('clear',ic('x',13),'icon-btn')+'</div>':'')+table(ms.slice(0,tableLimit))+'<div class="list-foot">'+ms.length+' naskah'+(ms.length>tableLimit?btn('more','Tampilkan lebih banyak','link-btn'):'')+'</div></section>';}
function tracker(){const ms=filterList(list('manuscript'));return '<div class="panel">'+filters()+'</div><div class="track-grid">'+stages.map((s,i)=>{const a=ms.filter(m=>m.stage===i);return '<section class="track"><h3><span>'+String(i+1).padStart(2,'0')+'</span>'+s+'<em>'+a.length+'</em></h3>'+a.map(m=>'<button data-a="open" data-id="'+m.id+'">'+fchip(m.format)+'<b>'+esc(m.title)+'</b><small>'+esc(person(m.lead).name)+' · '+labelDate(m.due)+'</small></button>').join('')+(!a.length?'<p>Belum ada naskah</p>':'')+'</section>';}).join('')+'</div>';}
function capacityRows(ms){return '<div class="capacity-list">'+people().map(p=>{const n=ms.filter(m=>m.lead===p.id||m.team.some(t=>t.member===p.id)).length;return '<div class="capacity-row">'+avatar(p.id)+'<div><strong>'+esc(p.name)+'</strong><div class="bar"><i style="width:'+(p.capacity?Math.min(100,100*n/p.capacity):0)+'%;background:'+(p.capacity&&n>p.capacity?'#b66853':'#60968e')+'"></i></div></div><small>'+n+' / '+(p.capacity||'—')+'</small></div>';}).join('')+'</div>';}


function calendar(){
 const ms=list('manuscript').filter(m=>m.due.startsWith(cal)),days=new Date(+cal.slice(0,4),+cal.slice(5),0).getDate(),offset=(new Date(cal+'-01T12:00:00').getDay()+6)%7;
 const shown=ms.filter(m=>!calDay||m.due===calDay).sort((a,b)=>a.due.localeCompare(b.due));
 return '<section class="panel"><div class="panel-title"><h2>'+monthName(cal)+'</h2><div class="actions">'+btn('prev',ic('left',16),'icon-btn')+btn('today','Bulan ini','btn small')+btn('next',ic('right',16),'icon-btn')+'</div></div><div class="calgrid">'+['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map(d=>'<b class="weekday">'+d+'</b>').join('')+'<div class="cal-gap" style="display:'+(offset?'block':'none')+';grid-column:span '+(offset||1)+'"></div>'+Array.from({length:days},(_,k)=>{const d=cal+'-'+String(k+1).padStart(2,'0'),a=ms.filter(m=>m.due===d);return '<button data-a="day" data-id="'+d+'" class="calcell '+(d===now?'is-today ':'')+(d===calDay?'picked':'')+'"><span>'+(k+1)+'</span>'+a.slice(0,2).map(m=>'<small style="--fc:'+formats[m.format].color+';--fl:'+formats[m.format].light+'">'+esc(m.title)+'</small>').join('')+(a.length>2?'<i>+'+(a.length-2)+' naskah</i>':'')+'</button>';}).join('')+'</div></section><section class="panel gap"><div class="panel-title"><h2>'+(calDay?'Agenda '+labelDate(calDay):'Agenda bulan ini')+'</h2>'+(calDay?btn('calendar-reset','Semua agenda','link-btn'):'')+'</div>'+table(shown)+'</section>';
}
function sourceList(){const a=list('source').filter(s=>(s.title+' '+s.author).toLowerCase().includes(query.toLowerCase()));return '<section class="panel"><div class="filters"><label class="search">'+ic('search',16)+'<input id="search" placeholder="Cari judul atau penulis sumber" value="'+esc(query)+'"></label></div><div class="table-scroll"><table><thead><tr>'+['Judul sumber','Penulis','Tahun','Status','Departemen','Versi'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+a.map(s=>'<tr><td>'+btn('source','<strong>'+esc(s.title)+'</strong><small>'+esc(s.type)+'</small>','plain-title',s.id)+'</td><td>'+esc(s.author)+'</td><td>'+s.year+'</td><td><span class="tag '+(s.status==='Terverifikasi'?'green':'amber')+'">'+s.status+'</span></td><td>'+esc(s.dept)+'</td><td>v'+ver('source',s.id)+'</td></tr>').join('')+'</tbody></table></div>'+(!a.length?empty('Sumber tidak ditemukan.'):'')+'</section>';}
function templates(){return '<div class="template-grid">'+formats.map((f,i)=>'<section class="template-card">'+cover(i,true)+'<div><small>'+f.size+'</small><h2>'+f.name+'</h2><p>'+f.sections.join(' · ')+'</p>'+btn('template','Lihat template '+ic('arrow',14),'link-btn',i)+'</div></section>').join('')+'</div>';}
function memberWork(id){return list('manuscript').filter(m=>!m.published&&(m.lead===id||m.team.some(t=>t.member===id)));}
function members(){return '<div class="member-grid">'+people().map(p=>{const a=memberWork(p.id);return '<section class="panel member-card"><div class="member-top">'+avatar(p.id)+btn('member',ic('edit',15),'icon-btn',p.id)+'</div><h2>'+esc(p.name)+'</h2><p>'+esc(p.dept||'Departemen belum diatur')+'</p><strong>'+a.length+' / '+(p.capacity||'—')+' penugasan aktif</strong><div class="bar"><i style="width:'+(p.capacity?Math.min(100,100*a.length/p.capacity):0)+'%;background:'+(p.capacity&&a.length>p.capacity?'#b66853':'#558c86')+'"></i></div><p>'+(!p.capacity?'Kapasitas belum diatur':a.length>p.capacity?'Melebihi kapasitas sebanyak '+(a.length-p.capacity)+' naskah':p.capacity-a.length+' slot tersedia')+'</p><details><summary>Lihat kontribusi</summary>'+list('manuscript').filter(m=>m.lead===p.id||m.team.some(t=>t.member===p.id)).map(m=>btn('open','<small>'+esc([...(m.lead===p.id?['PIC']:[]),...m.team.filter(t=>t.member===p.id).map(t=>t.role)].join(', '))+'</small>'+esc(m.title),'assignment',m.id)).join('')+'</details></section>';}).join('')+'</div>';}
const kindNames={manuscript:'Naskah',member:'Anggota',source:'Sumber',target:'Target'};
function histRows(rows){return rows.length?rows.slice().sort((a,b)=>b.saved.localeCompare(a.saved)||b.version-a.version).map(e=>'<button class="history-row" data-a="version" data-id="'+e.kind+'|'+e.entity+'|'+e.version+'"><span class="history-ico">'+ic('history',17)+'</span><span><b>'+esc(e.payload.title||e.payload.name||monthNameSafe(e.entity))+'</b><small>'+esc(e.summary)+' · '+esc(e.actor)+' · '+labelDate(e.saved,true)+'</small></span><em>v'+e.version+'</em>'+ic('right',14)+'</button>').join(''):empty('Belum ada perubahan.');}
function monthNameSafe(id){return /^\d{4}-\d{2}$/.test(id)?'Target '+monthName(id):id;}
function historyPage(){return '<section class="panel"><div class="filters"><select id="historyKind" aria-label="Jenis riwayat">'+opt('','Semua jenis',historyKind)+Object.entries(kindNames).map(([k,n])=>opt(k,n,historyKind)).join('')+'</select></div>'+histRows(entries.filter(e=>!historyKind||e.kind===historyKind))+'</section>';}
function showBox(type,title,html,wide=false){modal=type;dialog.className=wide?'wide':'';dialog.innerHTML='<header class="dialog-head"><h2>'+esc(title)+'</h2><button class="icon-btn" aria-label="Tutup" data-a="close">'+ic('x')+'</button></header><div class="dialog-body">'+html+'</div>';if(writer && (['source-form','member-form'].includes(type)||type==='detail'&&['Review','Kualitas'].includes(detailTab))){dialog.querySelectorAll('form input,form textarea,form select,form button[type=submit],[data-a=decision]').forEach(n=>n.disabled=true);}if(!dialog.open)dialog.showModal();dialog.scrollTop=0;dialog.querySelector('.dialog-body').scrollTop=0;}
const field=(label,inside,wide=false)=>'<label class="field '+(wide?'span2':'')+'"><span>'+label+'</span>'+inside+'</label>';
const input=(name,value='',type='text',attrs='required maxlength="400"')=>'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'>';
const select=(name,values,v)=>'<select name="'+name+'">'+values.map(x=>Array.isArray(x)?opt(x[0],x[1],v):opt(x,x,v)).join('')+'</select>';
const textarea=(name,v,attrs='rows="4"')=>'<textarea name="'+name+'" '+attrs+'>'+esc(v)+'</textarea>';
const form=(id,html,submit='Simpan perubahan')=>'<form id="'+id+'">'+html+'<div class="form-err" role="alert"></div><div class="form-actions">'+btn('close','Batal','btn')+'<button class="btn primary" type="submit">'+ic('check',16)+submit+'</button></div></form>';

function newManuscript(format = 0) {
  if (format === 5) return toast('Manara Journal masih dalam persiapan.');
  bridge.openPublication('', formatKeys[format]);
}
function manForm() {
  const m = editRecord;
  const team = people().map(p => [p.id, p.name]);
  const units = [...new Set(['', m.dept, ...departments])].map(d => [d, d || 'Belum ditentukan']);
  showBox('man-form', 'Progres · ' + m.title, form('man-form',
    '<div class="form-grid">' + field('Penanggung jawab', select('lead',team,m.lead)) +
    field('Departemen',select('dept',units,m.dept)) + field('Target terbit',input('due',m.due,'date','')) +
    field('Tahap riset', m.published ? '<strong>Terbit</strong>' : select('stage',stages.map((n,i)=>[i,n]),m.stage)) +
    '</div><h3 class="form-section">Kontributor</h3><div id="contributors">' +
    m.team.map(t=>contribRow(t.member,t.role)).join('') + '</div>' +
    btn('add-contrib',ic('plus',14)+'Tambah kontributor','link-btn') + '<h3 class="form-section">Sumber terkait</h3>' +
    list('source').map(s=>'<label class="checkline"><input type="checkbox" name="sources" value="'+esc(s.id)+'" '+
      (m.sources.includes(s.id)?'checked':'')+'>'+esc(s.title)+'</label>').join('')),true);
}

function contribRow(member='',role='Peneliti'){return '<div class="contrib">'+select('contribMember',people().map(p=>[p.id,p.name]),member)+select('contribRole',roles,role)+btn('remove-contrib',ic('x',14),'icon-btn')+'</div>';}
function openDetail(id,tab='Ringkasan'){detail=id;detailTab=tab;const m=entity('manuscript',id);if(!m)return;editRecord=structuredClone(m);base=ver('manuscript',id);reflectDetail();}
function reflectDetail(){const m=editRecord;let content='';
 if(detailTab==='Ringkasan')content='<div class="detail-grid">'+[['Penanggung jawab',person(m.lead).name],['Departemen',m.dept],['Target terbit',labelDate(m.due,true)],['Versi aktif','v'+base]].map(([k,v])=>'<div><small>'+k+'</small><strong>'+esc(v)+'</strong></div>').join('')+'</div><h3 class="form-section">Tahapan riset</h3><div class="steps">'+stages.map((s,i)=>'<div class="'+(i<m.stage||m.published?'done':i===m.stage?'current':'')+'"><i>'+(i<m.stage||m.published?ic('check',12):i+1)+'</i>'+s+'</div>').join('')+'</div><h3 class="form-section">Tim naskah</h3><p class="muted">'+esc([person(m.lead).name+' (PIC)',...m.team.map(t=>person(t.member).name+' ('+t.role+')')].join(' · '))+'</p><h3 class="form-section">Sumber terkait</h3>'+(m.sources.map(id=>{const s=entity('source',id);return s?'<div class="source-line">'+ic('book',16)+'<span>'+esc(s.title)+'<small>'+esc(s.author)+' · '+s.year+' · '+esc(s.status)+'</small></span></div>':'';}).join('')||'<p class="muted">Belum ada sumber terkait.</p>')+'<div class="form-actions">'+btn('cover','Pratinjau format','btn')+btn('edit',ic('edit',15)+'Sunting progres','btn primary')+'</div>';
 if(detailTab==='Isi naskah')content='<p class="muted">Isi, judul, dan status terbit dikelola dalam CMS Publikasi.</p>'+btn('cms','Buka naskah di CMS','btn primary',m.id);
 if(detailTab==='Kualitas')content=form('quality','<div class="readiness"><strong>Kelengkapan pemeriksaan</strong><b>'+readiness(m)+'%</b></div><div class="bar"><i style="width:'+readiness(m)+'%"></i></div>'+checks.map((c,i)=>'<label class="checkline"><input type="checkbox" name="quality" value="'+i+'" '+(m.quality[i]?'checked':'')+'>'+c+'</label>').join('')+'<p class="hint">Siap terbit memerlukan seluruh pemeriksaan selesai, persetujuan reviewer terbaru, dan naskah sudah mencapai tahap desain.</p>','Simpan checklist');
 if(detailTab==='Review')content=m.reviews.map((r,i)=>'<article class="review-item"><div><b>'+esc(r.reviewer)+'</b><small>'+labelDate(r.date)+'</small></div><span class="tag '+(r.decision==='Disetujui'?'green':'amber')+'">'+r.decision+'</span><p>'+esc(r.note)+'</p>'+(r.response?'<small>Tindak lanjut</small><p>'+esc(r.response)+'</p>':'')+btn('decision','Catat keputusan revisi','link-btn',i)+'</article>').join('')+form('review','<h3 class="form-section">Masukan reviewer</h3><div class="form-grid">'+field('Nama reviewer',input('reviewer'))+field('Keputusan',select('decision',['Menunggu keputusan','Perlu revisi','Disetujui'],'Menunggu keputusan'))+field('Masukan',textarea('note','','required rows="3" maxlength="5000"'),true)+field('Tindak lanjut revisi',textarea('response','','rows="2" maxlength="5000"'),true)+'</div>','Simpan masukan');
 if(detailTab==='Riwayat')content=histRows(entries.filter(e=>e.kind==='manuscript'&&e.entity===m.id));
 showBox('detail',m.title,'<div class="detail-label">'+fchip(m.format)+'<b>'+formats[m.format].name+'</b>'+tag(m)+'</div><div class="tabs">'+['Ringkasan','Isi naskah','Kualitas','Review','Riwayat'].map(t=>btn('tab',t,'tab '+(detailTab===t?'active':''),t)).join('')+'</div>'+content,true);
}
function sourceForm(id){const s=id?entity('source',id):{id:uid(),title:'',author:'',year:now.slice(0,4),type:'Artikel jurnal',url:'',status:'Perlu verifikasi',dept:departments[0],locator:''};editRecord=structuredClone(s);base=ver('source',s.id);showBox('source-form',id?'Metadata sumber':'Tambah sumber',form('source-form','<div class="form-grid">'+field('Judul sumber',input('title',s.title),true)+field('Penulis atau institusi',input('author',s.author))+field('Tahun',input('year',s.year,'text','required pattern="[0-9]{4}" maxlength="4"'))+field('Jenis sumber',select('type',['Artikel jurnal','Buku','Peraturan','Dataset','Catatan riset','Laporan','Sumber daring'],s.type))+field('Departemen',select('dept',departments,s.dept))+field('Status pemeriksaan',select('status',['Perlu verifikasi','Terverifikasi'],s.status))+field('URL sumber',input('url',s.url,'url','placeholder="https://" maxlength="2048"'))+field('Halaman, pasal, atau lokasi kutipan',input('locator',s.locator,'text','maxlength="1000"'),true)+'</div>'+(s.url?'<a class="source-link" href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">Buka tautan sumber ↗</a>':''),id?'Simpan versi baru':'Tambah sumber'));}
function memberForm(id){const p=id?person(id):{id:uid(),name:'',dept:'',capacity:null,color:'#557c88'};editRecord=structuredClone(p);base=ver('member',p.id);showBox('member-form',id?'Sunting anggota':'Tambah anggota',form('member-form','<div class="form-grid">'+field('Nama anggota',input('name',p.name),true)+field('Departemen',select('dept',[['','Pilih departemen'],...departments],p.dept))+field('Kapasitas naskah aktif',input('capacity',p.capacity??'','number','required min="1" max="100"'))+'</div>'));}
function showVersion(id){const [kind,entityId,v]=id.split('|'),e=entries.find(x=>x.kind===kind&&x.entity===entityId&&x.version===Number(v));if(!e)return;const p=e.payload;let html='';
 if(kind==='manuscript')html='<h3>'+esc(p.title)+'</h3><p>'+formats[p.format].name+' · '+esc(p.dept)+' · '+esc(person(p.lead).name)+'</p><p>'+tag(p)+' · Target '+labelDate(p.due,true)+'</p><div class="body-copy">'+esc(p.body)+'</div><h3>Pemeriksaan kualitas</h3>'+checks.map((c,i)=>'<p>'+(p.quality[i]?'✓':'○')+' '+c+'</p>').join('')+'<h3>Review</h3>'+(p.reviews.map(r=>'<p><b>'+esc(r.reviewer)+' · '+esc(r.decision)+'</b><br>'+esc(r.note)+'<br>'+esc(r.response)+'</p>').join('')||'Belum ada masukan.')+'<h3>Kontributor dan sumber</h3><p>'+esc(p.team.map(t=>person(t.member).name+' · '+t.role).join(', ')||'Belum ada kontributor tambahan.')+'</p><p>'+esc(p.sources.map(s=>entity('source',s)?.title||s).join(' · ')||'Belum ada sumber.')+'</p>';
 else {const labels={title:'Judul',author:'Penulis',year:'Tahun',type:'Jenis',url:'URL',status:'Status',dept:'Departemen',locator:'Lokasi kutipan',name:'Nama',capacity:'Kapasitas',amount:'Target publikasi'};html='<div class="detail-grid">'+Object.entries(p).filter(([k])=>labels[k]).map(([k,v])=>'<div><small>'+labels[k]+'</small><strong>'+esc(v||'—')+'</strong></div>').join('')+'</div>';}
 showBox('version','Arsip '+kindNames[kind].toLowerCase()+' · v'+e.version,'<p class="hint">'+esc(e.summary)+' · '+esc(e.actor)+' · '+labelDate(e.saved,true)+'</p>'+html+(detail&&kind==='manuscript'?'<div class="form-actions">'+btn('back-detail','Kembali ke riwayat','btn')+'</div>':''),true);
}


let coverData=null;
function templateView(i,m=null){
 const f=formats[i];coverData={i,m};
 const aspect=i===3?'4 / 5':i===4?'3 / 2':'210 / 297';
 const title=m?m.title:'Judul '+f.name,author=m?person(m.lead).name:'Nama penulis',body=m&&m.body?m.body:templateText(i);
 const bodyHtml=i===3?'<div class="slides">'+f.sections.map((s,n)=>'<section><small>Slide '+(n+1)+'</small><h3>'+s+'</h3></section>').join('')+'</div>':'<ol class="structure">'+f.sections.map(s=>'<li>'+s+'</li>').join('')+'</ol>';
 const coverHtml='<div class="print-cover" style="--cover:'+f.color+';aspect-ratio:'+aspect+'"><small>MANARA INSTITUTE</small><span>'+f.name.toUpperCase()+'</span><h2>'+esc(title)+'</h2>'+art(i)+'<b>'+esc(author)+'</b></div>';
 showBox('template',m?'Pratinjau publikasi':'Template '+f.name,'<div class="template-preview">'+coverHtml+'<div><span class="format-label">'+f.size+'</span><h3>Struktur '+(i===3?'karusel':'naskah')+'</h3>'+bodyHtml+'</div></div><div class="form-actions">'+btn('download',ic('download',15)+'Unduh sampul PNG','btn')+(i===3?'':btn('print','Cetak / PDF','btn'))+(!m&&i!==5?btn('use-template','Gunakan template','btn primary',i):'')+'</div>',true);
 el('printroot').innerHTML='<div class="printdoc layout-'+i+'">'+coverHtml+'<article><h1>'+esc(title)+'</h1><p>'+esc(author)+' · '+f.name+'</p><div class="body-copy">'+esc(body)+'</div></article></div>';
}
async function downloadCover(){const {i,m}=coverData,f=formats[i],c=document.createElement('canvas');c.width=i===3?1080:i===4?1500:1654;c.height=i===3?1350:i===4?1000:2339;const g=c.getContext('2d'),W=c.width,H=c.height;
 g.fillStyle=f.color;g.fillRect(0,0,W,H);g.fillStyle='#fff';g.font='bold '+Math.round(W*.026)+'px Arial';g.fillText('MANARA INSTITUTE',W*.085,H*.105);g.font=Math.round(W*.027)+'px Arial';g.fillText(f.name.toUpperCase(),W*.085,H*.21);
 const title=m?.title||'Judul '+f.name,words=title.split(/\s+/);let size=Math.round(W*.078),lines=[];
 function wrap(){g.font=size+'px Georgia';lines=[''];for(const t of words){const last=lines.length-1;if(lines[last]&&g.measureText(lines[last]+' '+t).width>W*.82)lines.push(t);else lines[last]=(lines[last]+' '+t).trim();}}
 wrap();while(lines.length*size*1.16>H*.44&&size>21){size-=2;wrap();}lines.forEach((line,k)=>g.fillText(line,W*.085,H*.31+k*size*1.16,W*.83));
 const svg=art(i).replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600" ').replace('stroke="currentColor"','stroke="#ffffff"');const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await image.decode();g.globalAlpha=.55;g.drawImage(image,0,H*.66,W,H*.34);g.globalAlpha=1;g.fillStyle=f.color;g.fillRect(0,H*.93,W,H*.07);g.fillStyle='#fff';g.font='bold '+Math.round(W*.026)+'px Arial';g.fillText(m?person(m.lead).name:'Nama penulis',W*.085,H*.973,W*.83);
 const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download='Manara-'+f.code+'-'+(m?m.id:'Template')+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(u),5000);
}
function goCatalog(rule='',format=-1){view('Katalog Naskah');special=rule;fmt=format;renderArea();}
function close(){if(saving)return;dialog.close();modal='';detail=null;editRecord=null;}
function decision(i){const r=editRecord.reviews[i];modalId=i;showBox('decision','Keputusan revisi',form('decision','<p class="hint">'+esc(r.reviewer)+' · '+esc(r.note)+'</p>'+field('Keputusan',select('decision',['Menunggu keputusan','Perlu revisi','Disetujui'],r.decision))+field('Tindak lanjut',textarea('response',r.response,'required rows="4" maxlength="5000"'))));}
function targetForm(){const t=entity('target',period)||{id:period,amount:1};editRecord=structuredClone(t);base=ver('target',period);showBox('target','Target publikasi',form('target',field('Jumlah publikasi · '+monthName(period),input('amount',t.amount,'number','required min="1" max="999"'))));}
document.addEventListener('click',async e=>{
 const node=e.target.closest('[data-a]');if(!node||saving)return;
 const a=node.dataset.a,id=node.dataset.id;e.preventDefault();
 switch(a){
 case 'nav':view(id);break;case 'menu':menu=!menu;render();break;case 'new':newManuscript(fmt>=0?fmt:0);break;
 case 'format':goCatalog('all',+id);break;case 'all-pipeline':goCatalog('active');break;case 'stat':if(id==='target'&&writer)toast('Target periode dikelola editor.');else if(id==='target')targetForm();else goCatalog(id);break;
 case 'alert':goCatalog(id);break;case 'clear':goCatalog();break;case 'more':tableLimit+=20;renderArea();break;
 case 'open':openDetail(id);break;case 'tab':detailTab=id;reflectDetail();break;case 'edit':manForm();break;case 'cms':bridge.openPublication(id);break;
 case 'decision':decision(+id);break;case 'close':close();break;case 'back-detail':openDetail(detail,'Riwayat');break;
 case 'template':detail=null;templateView(+id);break;case 'use-template':newManuscript(+id);break;case 'cover':templateView(editRecord.format,editRecord);break;
 case 'download':try{await downloadCover();}catch{toast('Unduhan gagal. Silakan coba lagi.');}break;case 'print':window.print();break;
 case 'to-calendar':cal=period;view('Kalender Editorial');break;case 'to-members':view('Kontribusi Anggota');break;
 case 'prev':case 'next':cal=otherMonth(cal,a==='prev'?-1:1);calDay='';renderArea();break;case 'today':cal=now.slice(0,7);calDay=now;renderArea();break;case 'day':calDay=calDay===id?'':id;renderArea();break;case 'calendar-reset':calDay='';renderArea();break;
 case 'source-new':sourceForm();break;case 'source':sourceForm(id);break;case 'member-new':memberForm();break;case 'member':memberForm(id);break;
 case 'add-contrib':qs('#contributors').insertAdjacentHTML('beforeend',contribRow());break;case 'remove-contrib':node.closest('.contrib').remove();break;
 case 'version':showVersion(id);break;
 }
});
document.addEventListener('change',e=>{
 const t=e.target,v=t.value;
 if(t.id==='period'){period=v;render();}else if(t.id==='fmt'){fmt=Number(v);renderArea();}else if(t.id==='stageFilter'){stageFilter=v;renderArea();}else if(t.id==='deptFilter'){deptFilter=v;renderArea();}else if(t.id==='historyKind'){historyKind=v;renderArea();}

});
document.addEventListener('input',e=>{if(e.target.id==='search'){query=e.target.value;let pos=e.target.selectionStart;renderArea();qs('#search').focus();qs('#search').setSelectionRange(pos,pos);}});
dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();else{detail=null;modal='';}});
async function save(kind,payload,summary,formEl){
 saving=true;formEl.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{

 const entry = await bridge.save({kind,payload,base,summary});
 lastLoad++;
 entries.push(entry);
 saving = false;
 dialog.close();
 render();
 if(kind === 'manuscript') openDetail(payload.id, formEl.id === 'quality' ? 'Kualitas' : ['review','decision'].includes(formEl.id) ? 'Review' : 'Ringkasan');
 else { detail=null; modal=''; }
 toast('Tersimpan di server · versi ' + entry.version);
 } catch(err) {
   if (err.response?.status === 409) {
     try { await fresh(); render(); } catch { /* Keep unsaved text visible. */ }
   }
   qs('.form-err',formEl).textContent = err.response?.data?.message || 'Gagal menyimpan ke server. Periksa koneksi dan coba lagi.';
 } finally {
   saving=false;
   formEl.querySelectorAll('button').forEach(b=>b.disabled=false);
 }
}

document.addEventListener('submit',async e=>{
 e.preventDefault();if(saving)return;const f=e.target,d=new FormData(f),get=k=>String(d.get(k)??'').trim();const p=structuredClone(editRecord);
 if(f.id==='man-form'){

 Object.assign(p,{lead:get('lead'),dept:get('dept'),due:get('due'),stage:p.published ? 9 : Number(get('stage')),
   sources:d.getAll('sources'),team:[...f.querySelectorAll('.contrib')].map(row=>({
     member:qs('[name=contribMember]',row).value,role:qs('[name=contribRole]',row).value
   }))});
 await save('manuscript',p,'Tahap, tenggat, atau penugasan diperbarui',f);

 }else if(f.id==='quality'){p.quality=checks.map((_,i)=>d.getAll('quality').includes(String(i)));p.updated=now;await save('manuscript',p,'Checklist kualitas dan sitasi diperbarui',f);}
 else if(f.id==='review'){p.reviews.push({id:uid(),reviewer:get('reviewer'),note:get('note'),decision:get('decision'),response:get('response'),date:now});p.updated=now;await save('manuscript',p,'Masukan reviewer dicatat',f);}
 else if(f.id==='decision'){p.reviews[modalId]={...p.reviews[modalId],decision:get('decision'),response:get('response')};p.updated=now;await save('manuscript',p,'Keputusan revisi diperbarui',f);}
 else if(f.id==='source-form'){for(const k of ['title','author','year','type','dept','status','url','locator'])p[k]=get(k);await save('source',p,base?'Metadata sumber diperbarui':'Sumber ditambahkan',f);}
 else if(f.id==='member-form'){Object.assign(p,{name:get('name'),dept:get('dept'),capacity:+get('capacity')});await save('member',p,base?'Profil dan kapasitas diperbarui':'Anggota ditambahkan',f);}
 else if(f.id==='target'){p.amount=+get('amount');await save('target',p,'Target periode diperbarui',f);}
});

async function refreshView(initial = false) {
  if (refreshing || dialog.open || saving || document.hidden) return;
  refreshing = true;
  try {
    await fresh();
    if (!dialog.open && !saving) {
      if (initial || !document.getElementById('area')) render();
      else if (!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)) renderArea();
    }
    el('connection').hidden = true;
  } catch {
    el('connection').hidden = false;
  } finally { refreshing = false; }
}
window.startEditorial = function (api) {
  if (bridge) return;
  bridge = api;
  el('retry').onclick = () => refreshView(true);
  refreshView(true);
  window.addEventListener('focus', () => refreshView());
  document.addEventListener('visibilitychange', () => refreshView());
  setInterval(() => refreshView(), 45000);
};
if (window.parent === window) location.replace('/dashboard/publikasi/editorial');
