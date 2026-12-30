// Makieta API panelu: zmyślone dane, żadnej prawdziwej bazy. Zegar strony ustawia render.mjs (30.12.2026, 18:10).
import { todayInWarsaw } from '/js/rsaas/format.js';
const T = todayInWarsaw();
const tables = [2,2,2,2,2,2,4,4,4,4,6,6,8].map((seats,i)=>({id:i+1,label:String(i+1),seats,min_party:1,active:true,upcoming:0,room:i<8?null:'Ogródek',shape:i<6?'round':i>9?'rect':'square',rotation:0,...((p)=>p?{pos_x:p[0],pos_y:p[1]}:{pos_x:null,pos_y:null})([[12,17],[37,17],[63,17],[88,17],[12,50],[37,50],[66,54],[88,54]][i])}));
const hm = m => `${String(Math.floor(m/60)%24).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const min = s => +s.slice(0,2)*60 + +s.slice(3,5);
let nr = 0;
const mk = (t,a,b,p,n,x={}) => ({id:`r${++nr}`,start_time:a,end_time:b,starts_at:new Date(`${T}T${a}:00+01:00`).toISOString(),ends_at:new Date(`${T}T${b}:00+01:00`).toISOString(),table_ids:[t],guest_lates:0,left_at:null,moved_from:null,staff_changed_at:null,eta_min:null,guest_confirmed_at:null,party_size:p,table_label:String(t),table_seats:tables[t-1].seats,guest_name:n,guest_phone:'+48600000000',guest_email:null,comment:null,status:'confirmed',source:'online',ref:null,lang:'pl',revision:0,created_at:new Date().toISOString(),guest_id:'g'+nr,guest_visits:1,guest_no_shows:0,guest_note:null,arrived_at:null,...x});
const here = { arrived_at: 'x' };
const store = [
  mk(2,'17:00','19:00',2,'Adam W.',here),
  mk(5,'17:30','19:30',2,'Ewa P.',here),
  mk(7,'17:45','19:45',4,'Magda K.',{...here,comment:'Urodziny, prosimy o świeczkę'}),
  mk(3,'18:30','20:30',2,'Tomek N.'),
  mk(11,'19:00','21:00',6,'Kasia L.'),
  mk(8,'19:30','21:30',3,'Ola W.',{source:'phone'}),
  mk(13,'18:00','21:00',8,'Firma Nowak',here),
  mk(1,'20:00','22:00',2,'Piotr Z.'),
  ...(parent.CFG?.spozniony ? [mk(4,'17:50','19:20',2,'Iza R.')] : []),
  // dzięki tym trzem godziny 18:30-19:30 są dla 4 osób przekreślone
  mk(9,'18:45','19:45',4,'Julia B.'),
  mk(10,'18:30','19:45',4,'Michał W.'),
  mk(12,'18:45','19:45',5,'Natalia Z.'),
];
const st = { ok:true, restaurant:{online_booking:true,phone:'',notify_email:''}, tables,
  hours:[1,2,3,4,5,6,7].map(w=>({weekday:w,opens_min:720,closes_min:1380})),
  settings:{max_party:8,durations_min:[90,120,150,180],default_duration_min:120,min_lead_min:60,booking_horizon_days:60,max_active_per_phone:2,guest_cancel_min_before:120,noshow_grace_min:15,reminders:true,daily_digest:true,digest_hour:9,rules_text:'',rules_translations:{}} };
let tick = [];
export const api = new Proxy({
  getSession: async()=>({}), onAuthChange:()=>()=>{}, isStaff: async()=>true,
  config: async()=>({role:'owner',version:10,restaurant:{},settings:{...st.settings,guest_retention_months:12},tables:tables.map(t=>({...t}))}),
  dayReservations: async d => d===T ? store.map(r=>({...r})) : [], openingHours: async()=>st.hours, closures: async()=>[],
  inquiries: async()=>[], pushConfig: async()=>({enabled:false}), getSettings: async()=>st, waitlist: async()=>[], guests: async()=>[],
  createReservation: async p => {
    const t = p.tableIds?.[0] ?? 9;
    const r = mk(t, p.time, hm(min(p.time)+p.duration), p.party, p.name, {source:'phone'});
    store.push(r); setTimeout(()=>tick.forEach(f=>f()), 50);
    return { ok:true, table_label:String(t), reservation:{ guest_name:p.name, date:T, time:p.time, end_time:r.end_time, party_size:p.party, table_label:String(t) } };
  },
  onWaitlistChange:()=>()=>{}, onInquiriesChange:()=>()=>{},
  onReservationsChange:(cb,s)=>{ tick.push(cb); s(true); return ()=>{}; },
}, { get:(o,k)=> o[k] ?? (async()=>{ console.error('mock: '+String(k)); return {}; }) });
