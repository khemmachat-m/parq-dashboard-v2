/**
 * DashboardApp.jsx — Process 2: Interactive Operations Dashboard
 *
 * Reads parsed CSV data from IndexedDB (written by Process 1).
 * No re-upload needed — data persists across page refreshes.
 *
 * ─── FIELD MAPPING ────────────────────────────────────────────────────────────
 * Right-hand values are the EXACT Mozart CSV column headers.
 * Keys starting with _ are raw ID fields used internally for master-data joins.
 * Update any value here if your export uses a different column name.
 * ──────────────────────────────────────────────────────────────────────────────
 */
import { useState, useMemo, useRef, useEffect } from 'react';
import { loadFromCache, clearCache } from './csvCache.js';

// ─── Mozart CWO column mapping ────────────────────────────────────────────────
export const CWO_MAP = {
  id:              'Name',          // Work Order number
  date:            'CreatedOn',     // Creation date
  _locationId:     'LocationId',    // → enriched to location label
  _eventTypeId:    'EventTypeId',   // → enriched to eventType label
  _problemTypeId:  'ProblemTypeId', // → enriched to problemType label
  _assetId:        'AssetId',       // → enriched to asset label
  _priorityId:     'PriorityId',    // → enriched to priority label
  _statusId:       'StatusId',      // → enriched to status label
  _closedOn:       'ClosedOn',      // fallback for status derivation
  _completedBy:    'CompletedBy',
  shortdesc:       'Description',   // short description / subject
  resolution:      'ClosureComment',
  technician:      'CreatedBy',
};

// ─── Mozart Cases column mapping ─────────────────────────────────────────────
export const CASES_MAP = {
  id:                'CaseNo',
  date:              'CreatedOn',
  _locationId:       'LocationId',
  location:          'LocationName',  // Cases often has this direct column
  _eventTypeId:      'EventTypeId',
  _priorityId:       'PriorityId',
  _isCritical:       'IsCritical',    // fallback: "true"/"false"
  _statusId:         'StatusId',
  _closedOn:         'ClosedOn',
  type:              'CaseTypeId',
  subject:           'Description',
  description:       'Description',
  raisedBy:          'CreatedBy',
  completioncomment: 'CompletionComment',
  closurecomment:    'ClosureComment',
};

// ─── Mozart PPM column mapping ────────────────────────────────────────────────
export const PPM_MAP = {
  id:               'Id',
  date:             'CreatedOn',
  _locationId:      'LocationId',
  _eventTypeId:     'EventTypeId',
  _assetId:         'AssetId',
  _frequencyTypeId: 'FrequencyTypeId',
  _statusId:        'StatusId',
  _isOverdue:       'IsOverdue',     // "true"/"false" — used for status derivation
  _isCancelled:     'IsCancelled',
  _isActive:        'IsActive',
  _closedOn:        'ClosedOn',
  _completedBy:     'CompletedBy',
  completion:       'ActualCompletion',
  technician:       'CreatedBy',
};

// ─── Mozart Status ID → label ─────────────────────────────────────────────────
// Adjust these numbers if your Mozart instance uses different IDs.
const STATUS_ID_LABEL = {
  '0': 'Open', '1': 'In Progress', '2': 'Closed', '3': 'Cancelled',
  '4': 'Completed', '5': 'Overdue', '6': 'Scheduled',
  // Text fallbacks (in case Mozart exports text instead of ID)
  'open': 'Open', 'inprogress': 'In Progress', 'closed': 'Closed',
  'cancelled': 'Cancelled', 'completed': 'Completed', 'overdue': 'Overdue',
  'scheduled': 'Scheduled',
};

// ─── Read a raw Mozart row, pulling both mapped fields and all pass-through cols ─
function normalizeRow(raw, fieldMap) {
  const out = {};
  for (const [internal, csvCol] of Object.entries(fieldMap)) {
    out[internal] = raw[csvCol] !== undefined ? raw[csvCol]
      : raw[internal] !== undefined ? raw[internal] : '';
  }
  for (const k of Object.keys(raw)) { if (!(k in out)) out[k] = raw[k]; }
  return out;
}

// ─── Build ID → label lookup from a master data array ────────────────────────
function buildLookup(rows, idCol, labelCol) {
  if (!rows || !rows.length) return {};
  const map = {};
  rows.forEach(r => {
    const id = r[idCol];
    if (id !== undefined && id !== null && String(id).trim() !== '') {
      map[String(id).trim()] = (r[labelCol] || '').trim();
    }
  });
  return map;
}

// ─── Derive human-readable status ─────────────────────────────────────────────
function deriveStatus(r, type) {
  // PPM: use boolean flags (no StatusId in Mozart PPM)
  if (type === 'PPM') {
    const bool = v => String(v).toLowerCase() === 'true';
    if (bool(r._isOverdue))  return 'Overdue';
    if (bool(r._isCancelled))return 'Cancelled';
    if (r._closedOn || r._completedBy) return 'Completed';
    if (bool(r._isActive))   return 'In Progress';
    return 'Scheduled';
  }
  // CWO / Cases: try StatusId first, then fallback to date-based derivation
  if (r._statusId !== undefined && r._statusId !== '') {
    const key = String(r._statusId).trim().toLowerCase().replace(/\s/g, '');
    const mapped = STATUS_ID_LABEL[key] || STATUS_ID_LABEL[String(r._statusId).trim()];
    if (mapped) return mapped;
    // Return the raw value if it looks like already-human text
    const raw = String(r._statusId).trim();
    if (raw.length > 0 && isNaN(raw)) return raw;
  }
  // Final fallback: derive from presence of ClosedOn / CompletedBy
  if (r._closedOn && String(r._closedOn).trim()) return 'Closed';
  if (r._completedBy && String(r._completedBy).trim()) return 'Closed';
  return 'Open';
}

// ─── Master-data enrichment ────────────────────────────────────────────────────
// Joins ID fields in each record against master data lookups to produce
// human-readable location / eventType / asset / priority / etc. values.
function enrichAll(normalized, master = {}) {
  // Build all lookup maps
  const locMap   = {
    ...buildLookup(master.locations,  'Id', 'Name'),
    ...buildLookup(master.locations,  'Id', 'FullName'),   // prefer FullName if available
  };
  // Re-build so FullName wins when present
  if (master.locations) {
    master.locations.forEach(r => {
      const id = String(r.Id ?? '').trim();
      if (!id) return;
      if (r.FullName && r.FullName.trim()) locMap[id] = r.FullName.trim();
      else if (r.Name && r.Name.trim())    locMap[id] = r.Name.trim();
    });
  }

  const assetMap  = buildLookup(master.assets,            'Id', 'Name');
  const evtMap    = buildLookup(master.eventTypes,         'Id', 'Description');
  const freqMap   = buildLookup(master.frequencyTypes,     'Id', 'Description');
  const priMap    = buildLookup(master.priorities,         'Id', 'Name');
  const svcMap    = buildLookup(master.serviceCategories,  'Id', 'Name');

  // Problem Types: Mozart uses Name as human label + ServiceCategory for classification
  // Build both Id-based and Name-based lookup
  const probMap = {};
  if (master.problemTypes) {
    master.problemTypes.forEach(r => {
      if (r.Id  !== undefined) probMap[String(r.Id).trim()]   = r.Name || '';
      if (r.Name !== undefined) probMap[String(r.Name).trim()] = r.Name || '';
    });
  }

  // Service category lookup from problem types (for service classification)
  const probSvcMap = {};
  if (master.problemTypes) {
    master.problemTypes.forEach(r => {
      if (r.Name) probSvcMap[String(r.Name).trim()] = r.ServiceCategory || '';
    });
  }

  const resolve = (id, map) => {
    if (!id && id !== 0) return '';
    const s = String(id).trim();
    return s ? (map[s] || '') : '';
  };

  const enrichRow = (r, type) => {
    // Resolve all ID fields to labels.
    // Pre-enriched columns (Location_FullName, Asset_Name, etc.) from parq-dashboard v1
    // are used as fallbacks when master-data lookup maps are empty.
    const location    = r.location
      || resolve(r._locationId, locMap)
      || r.Location_FullName || r.Location_Name
      || String(r._locationId || '').trim();
    const eventType   = resolve(r._eventTypeId,   evtMap)
      || r.EventType_Description || r.EventType_Code
      || String(r._eventTypeId   || '').trim();
    const asset       = resolve(r._assetId,       assetMap)
      || r.Asset_Name
      || String(r._assetId       || '').trim();
    const priority    = resolve(r._priorityId,    priMap)
      || r.Priority_Name
      || String(r._priorityId    || '').trim()
      || (String(r._isCritical).toLowerCase() === 'true' ? 'Critical' : '');
    const problemType = resolve(r._problemTypeId, probMap)
      || r.ProblemType_Description || r.ProblemType_Code
      || String(r._problemTypeId || '').trim();
    const frequency   = resolve(r._frequencyTypeId, freqMap)
      || r.FrequencyType_Name || r.FrequencyType_Code
      || String(r._frequencyTypeId || '').trim();
    const category    = resolve(r._serviceCategoryId, svcMap)
      || r.ServiceCategory_Name
      || probSvcMap[problemType] || r.category || '';
    // For PPM pre-enriched rows use the pre-computed Status_Label; others derive normally
    const status      = (type === 'PPM' && r.Status_Label) ? r.Status_Label : deriveStatus(r, type);

    return {
      ...r,
      location:    location    || '—',
      eventType:   eventType   || '—',
      asset:       asset       || '—',
      priority:    priority    || '—',
      problemType: problemType || '—',
      frequency:   frequency   || '—',
      category,
      status,
    };
  };

  return {
    CWO:   normalized.CWO.map(r   => enrichRow(r, 'CWO')),
    Cases: normalized.Cases.map(r => enrichRow(r, 'Cases')),
    PPM:   normalized.PPM.map(r   => enrichRow(r, 'PPM')),
  };
}

// ─── Service Classification ───────────────────────────────────────────────────
const HARD_KW = ['ahu','fcu','pump','cctv','fan','hv ','switchgear','chiller','cooling tower',
  'db-','lift','escalator','fire','pipe','drain','hvac','electrical pm','plumbing','boiler',
  'generator','ups','bms','acs','socket','lighting','ventilation','compressor','thermostat'];
const SOFT_KW = ['pest','cleaning','housekeep','security','waste','landscape','garden',
  'janitorial','sanitiz','uniform','receptionist','parking attend','signage','access card','cosmetic'];

function classifyService(r) {
  const hay = [r.asset, r.eventType, r.problemType, r.category].join(' ').toLowerCase();
  if (SOFT_KW.some(k => hay.includes(k))) return 'Soft';
  if (HARD_KW.some(k => hay.includes(k))) return 'Hard';
  return 'Hard';
}

// ─── Date helpers ─────────────────────────────────────────────────────────────
// Mozart exports dates in multiple possible formats. Normalise to YYYY-MM-DD
// so JS string comparison works correctly with <input type="date"> values.
function parseDateToISO(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';

  // Already ISO: 2026-03-06 or 2026-03-06T10:25:00
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  // DD/MM/YYYY or DD/MM/YYYY HH:MM (most common Mozart locale)
  const dmY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmY) return `${dmY[3]}-${dmY[2].padStart(2,'0')}-${dmY[1].padStart(2,'0')}`;

  // MM/DD/YYYY
  const mdY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (mdY) return `${mdY[3]}-${mdY[1].padStart(2,'0')}-${mdY[2].padStart(2,'0')}`;

  // Last resort: let JS parse it and extract date part
  try {
    const d = new Date(s);
    if (!isNaN(d)) return d.toISOString().slice(0, 10);
  } catch {}
  return '';
}

// Quick-select preset ranges
function isoDate(d) { return d.toISOString().slice(0,10); }
const DATE_PRESETS = [
  { label:'Last 7 days',  get() { const t=new Date(); const f=new Date(t); f.setDate(f.getDate()-6);   return [isoDate(f), isoDate(t)]; } },
  { label:'Last 30 days', get() { const t=new Date(); const f=new Date(t); f.setDate(f.getDate()-29);  return [isoDate(f), isoDate(t)]; } },
  { label:'This month',   get() { const t=new Date(); return [isoDate(new Date(t.getFullYear(),t.getMonth(),1)),  isoDate(new Date(t.getFullYear(),t.getMonth()+1,0))]; } },
  { label:'Last month',   get() { const t=new Date(); return [isoDate(new Date(t.getFullYear(),t.getMonth()-1,1)),isoDate(new Date(t.getFullYear(),t.getMonth(),0))]; } },
  { label:'This year',    get() { const t=new Date(); return [isoDate(new Date(t.getFullYear(),0,1)),   isoDate(new Date(t.getFullYear(),11,31))]; } },
];

// ─── Constants ────────────────────────────────────────────────────────────────
const STATUS_META = {
  Completed:    { bg:'#064e3b', text:'#6ee7b7', dot:'#10b981' },
  Closed:       { bg:'#064e3b', text:'#6ee7b7', dot:'#10b981' },
  'In Progress':{ bg:'#451a03', text:'#fcd34d', dot:'#f59e0b' },
  Open:         { bg:'#1e3a5f', text:'#93c5fd', dot:'#3b82f6' },
  Scheduled:    { bg:'#2e1065', text:'#c4b5fd', dot:'#8b5cf6' },
  Overdue:      { bg:'#450a0a', text:'#fca5a5', dot:'#ef4444' },
};
const PRI_COLOR = { Critical:'#f87171', High:'#fb923c', Medium:'#fbbf24', Low:'#94a3b8' };
const PRI_ORDER = { Critical:0, High:1, Medium:2, Low:3 };
const TAB_META  = {
  CWO:   { label:'Corrective Work Orders', color:'#38bdf8', icon:'🔧' },
  Cases: { label:'Cases',                  color:'#a78bfa', icon:'📋' },
  PPM:   { label:'PPM Work Orders',        color:'#34d399', icon:'🗓' },
};
const SRC_COLOR = { CWO:'#38bdf8', Case:'#a78bfa', PPM:'#34d399' };

// ─── Atoms ────────────────────────────────────────────────────────────────────
const Badge = ({ status }) => {
  const c = STATUS_META[status] || { bg:'#1e293b', text:'#94a3b8', dot:'#64748b' };
  return (
    <span style={{ background:c.bg, color:c.text, borderRadius:20, padding:'3px 10px', fontSize:11,
      fontWeight:700, display:'inline-flex', alignItems:'center', gap:5, whiteSpace:'nowrap' }}>
      <span style={{ width:6, height:6, borderRadius:'50%', background:c.dot, flexShrink:0 }} />{status}
    </span>
  );
};
const PriDot = ({ p }) => (
  <span style={{ display:'inline-flex', alignItems:'center', gap:5, fontSize:12, fontWeight:600, color:PRI_COLOR[p]||'#94a3b8' }}>
    <span style={{ width:7, height:7, borderRadius:'50%', background:PRI_COLOR[p]||'#9ca3af' }} />{p}
  </span>
);
const MiniBar = ({ v, color }) => (
  <div style={{ background:'#1e293b', borderRadius:4, height:5, width:60, display:'inline-block', verticalAlign:'middle', overflow:'hidden' }}>
    <div style={{ width:`${Number(v)||0}%`, height:'100%', background:color, borderRadius:4 }} />
  </div>
);
const SrcChip = ({ src }) => (
  <span style={{ background:`${SRC_COLOR[src]}22`, color:SRC_COLOR[src], borderRadius:6, padding:'2px 8px',
    fontSize:10, fontWeight:700, letterSpacing:1, textTransform:'uppercase' }}>{src}</span>
);

// ─── Column Filter Dropdown ────────────────────────────────────────────────────
function ColFilter({ col, values, active, onChange, color }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useEffect(() => {
    const h = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const isActive = active && active !== 'All';
  return (
    <span ref={ref} style={{ position:'relative', display:'inline-block' }}>
      <button onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
        style={{ background:'none', border:'none', cursor:'pointer', padding:'0 2px',
          color:isActive ? color : '#475569', fontSize:12 }} title={`Filter ${col}`}>
        {isActive ? '●' : '⌄'}
      </button>
      {open && (
        <div style={{ position:'absolute', top:'100%', left:0, zIndex:999, background:'#0f172a',
          border:'1px solid #334155', borderRadius:10, padding:6, minWidth:160,
          boxShadow:'0 16px 40px rgba(0,0,0,.6)', maxHeight:280, overflowY:'auto' }}>
          {['All', ...values].map(v => (
            <div key={v} onClick={() => { onChange(v); setOpen(false); }}
              style={{ padding:'7px 12px', borderRadius:6, cursor:'pointer', fontSize:12,
                fontWeight:v===active?700:400, color:v===active?color:'#cbd5e1',
                background:v===active?'#1e293b':'transparent' }}
              onMouseEnter={e => { if (v !== active) e.target.style.background='#1e293b'; }}
              onMouseLeave={e => { if (v !== active) e.target.style.background='transparent'; }}>
              {v}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

// ─── Detail Modal ──────────────────────────────────────────────────────────────
function DetailModal({ record, type, onClose }) {
  if (!record) return null;
  const color = TAB_META[type]?.color || '#38bdf8';
  const SvcLabel = () => (
    <span style={{ color:record._service==='Soft'?'#fb923c':'#38bdf8', fontWeight:700 }}>
      {record._service} Service
    </span>
  );
  const fields =
    type === 'CWO' ? [
      ['ID',record.id],['Date',record.date],['Location',record.location],
      ['Event Type',record.eventType],['Problem Type',record.problemType],['Asset',record.asset],
      ['Service',<SvcLabel />],
      ['Priority',<PriDot p={record.priority} />],['Status',<Badge status={record.status} />],
      ['Technician',record.technician],
      ['Short Description',record.shortdesc || <em style={{color:'#475569'}}>—</em>],
      ['Resolution',record.resolution || <em style={{color:'#475569'}}>Not yet resolved</em>],
    ] : type === 'Cases' ? [
      ['ID',record.id],['Date',record.date],['Location',record.location],
      ['Event Type',record.eventType],['Problem Type',record.problemType],['Asset',record.asset],
      ['Service',<SvcLabel />],
      ['Type',record.type],['Priority',<PriDot p={record.priority} />],['Status',<Badge status={record.status} />],
      ['Raised By',record.raisedBy],
      ['Description',record.description || <em style={{color:'#475569'}}>—</em>],
      ['Completion Comment',record.completioncomment || <em style={{color:'#475569'}}>—</em>],
      ['Closure Comment',record.closurecomment || <em style={{color:'#475569'}}>—</em>],
    ] : [
      ['ID',record.id],['Date',record.date],['Location',record.location],
      ['Event Type',record.eventType],['Asset',record.asset],
      ['Service',<SvcLabel />],
      ['Frequency',record.frequency],['Status',<Badge status={record.status} />],
      ['Completion',<><MiniBar v={record.completion} color={color}/><span style={{marginLeft:8,fontSize:12,color:'#94a3b8'}}>{record.completion}%</span></>],
      ['Technician',record.technician],
    ];
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.82)', display:'flex',
      alignItems:'center', justifyContent:'center', zIndex:2000, backdropFilter:'blur(6px)' }}
      onClick={onClose}>
      <div style={{ background:'#0f172a', borderRadius:20, padding:32, maxWidth:560, width:'92%',
        boxShadow:`0 0 0 1px ${color}44, 0 32px 80px rgba(0,0,0,.7)`, maxHeight:'88vh', overflowY:'auto' }}
        onClick={e => e.stopPropagation()}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:24 }}>
          <div>
            <div style={{ fontSize:10, fontWeight:700, color, letterSpacing:2.5, textTransform:'uppercase', marginBottom:4 }}>
              {TAB_META[type]?.label || type}
            </div>
            <div style={{ fontSize:24, fontWeight:800, color:'#f1f5f9', fontFamily:"'Syne',sans-serif" }}>{record.id}</div>
            <div style={{ fontSize:13, color:'#475569', marginTop:2 }}>{record.location} · {record.date}</div>
          </div>
          <button onClick={onClose} style={{ background:'#1e293b', border:'none', borderRadius:10, width:36, height:36,
            cursor:'pointer', fontSize:18, color:'#64748b', flexShrink:0 }}>×</button>
        </div>
        <table style={{ width:'100%', borderCollapse:'collapse' }}>
          <tbody>
            {fields.map(([label, val], i) => (
              <tr key={i} style={{ borderTop:'1px solid #1e293b' }}>
                <td style={{ padding:'10px 4px', fontSize:10, fontWeight:700, color:'#475569',
                  textTransform:'uppercase', letterSpacing:1.2, width:150, verticalAlign:'top',
                  fontFamily:"'JetBrains Mono',monospace" }}>{label}</td>
                <td style={{ padding:'10px 4px', fontSize:13, color:'#e2e8f0', lineHeight:1.6 }}>{val}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Hotspot Drill-Down ────────────────────────────────────────────────────────
function HotspotDrillDown({ records, onOpenDetail }) {
  const [srcFilter,  setSrcFilter]  = useState('All');
  const [sortCol,    setSortCol]    = useState('date');
  const [sortDir,    setSortDir]    = useState('desc');
  const [colFilters, setColFilters] = useState({});

  const DRILL_COLS = [
    { key:'_src',     label:'Source',      sortable:true,  filterable:true  },
    { key:'id',       label:'ID',          sortable:true,  filterable:false },
    { key:'date',     label:'Date',        sortable:true,  filterable:false },
    { key:'location', label:'Location',    sortable:true,  filterable:true  },
    { key:'asset',    label:'Asset',       sortable:true,  filterable:true  },
    { key:'status',   label:'Status',      sortable:true,  filterable:true  },
    { key:'priority', label:'Priority',    sortable:true,  filterable:true  },
    { key:'_desc',    label:'Description', sortable:false, filterable:false },
  ];

  const filterValues = useMemo(() => {
    const out = {};
    DRILL_COLS.filter(c => c.filterable).forEach(c => {
      const vals = c.key === '_src'
        ? [...new Set(records.map(r => r._src))]
        : [...new Set(records.map(r => r[c.key]).filter(Boolean))];
      out[c.key] = vals.sort();
    });
    return out;
  }, [records]);

  const processed = useMemo(() => {
    let rows = srcFilter === 'All' ? records : records.filter(r => r._src === srcFilter);
    Object.entries(colFilters).forEach(([k, v]) => {
      if (!v || v === 'All') return;
      rows = rows.filter(r => (k === '_src' ? r._src : r[k]) === v);
    });
    rows = [...rows].sort((a, b) => {
      if (sortCol === 'priority') {
        const av = PRI_ORDER[a.priority] ?? 9, bv = PRI_ORDER[b.priority] ?? 9;
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const av = String(sortCol === '_src' ? a._src : a[sortCol] ?? '').toLowerCase();
      const bv = String(sortCol === '_src' ? b._src : b[sortCol] ?? '').toLowerCase();
      return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    return rows;
  }, [records, srcFilter, colFilters, sortCol, sortDir]);

  const handleSort = key => {
    if (sortCol === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortCol(key); setSortDir('asc'); }
  };

  const activeFilters = Object.values(colFilters).filter(v => v && v !== 'All').length;
  const resetDrill    = () => { setColFilters({}); setSrcFilter('All'); setSortCol('date'); setSortDir('desc'); };

  return (
    <tr>
      <td colSpan={8} style={{ padding:0, background:'#050c18' }}>
        <div style={{ margin:'0 0 0 32px', borderLeft:'2px solid #1e3a5f', padding:'14px 0 14px 18px' }}>
          {/* Source chips */}
          <div style={{ display:'flex', gap:6, marginBottom:12, alignItems:'center', flexWrap:'wrap' }}>
            <span style={{ fontSize:10, color:'#475569', fontWeight:700, letterSpacing:1.5, textTransform:'uppercase', marginRight:4 }}>Source:</span>
            {['All','CWO','Case','PPM'].map(s => {
              const cnt    = s === 'All' ? records.length : records.filter(r => r._src === s).length;
              const active = srcFilter === s;
              return (
                <button key={s} onClick={() => { setSrcFilter(s); setColFilters({}); }}
                  style={{ padding:'4px 12px', borderRadius:6, cursor:'pointer', fontSize:11, fontWeight:700,
                    border:`1px solid ${active?(SRC_COLOR[s]||'#f97316'):'#1e293b'}`,
                    background:active?`${(SRC_COLOR[s]||'#f97316')}22`:'transparent',
                    color:active?(SRC_COLOR[s]||'#f97316'):'#64748b', transition:'all .15s' }}>
                  {s} <span style={{ opacity:.65 }}>({cnt})</span>
                </button>
              );
            })}
            {(activeFilters > 0 || srcFilter !== 'All') && (
              <button onClick={resetDrill} style={{ padding:'4px 12px', borderRadius:6, border:'1px solid #f87171',
                background:'#1a0a0a', color:'#f87171', fontSize:11, fontWeight:700, cursor:'pointer' }}>
                ✕ Reset
              </button>
            )}
            <div style={{ marginLeft:'auto', display:'flex', gap:10, alignItems:'center' }}>
              {activeFilters > 0 && <span style={{ fontSize:11, color:'#f97316', fontWeight:700 }}>{activeFilters} filter{activeFilters>1?'s':''} active</span>}
              <span style={{ fontSize:11, color:'#334155', fontFamily:"'JetBrains Mono',monospace" }}>{processed.length}/{records.length} records</span>
            </div>
          </div>

          {/* Sub-table */}
          <div style={{ overflowX:'auto', paddingRight:16 }}>
            <table style={{ width:'100%', borderCollapse:'collapse', minWidth:700 }}>
              <thead>
                <tr style={{ background:'#081020' }}>
                  {DRILL_COLS.map(c => {
                    const isSorted  = sortCol === c.key;
                    const hasFilter = colFilters[c.key] && colFilters[c.key] !== 'All';
                    const accent    = '#f97316';
                    return (
                      <th key={c.key} style={{ padding:'9px 10px', textAlign:'left', whiteSpace:'nowrap',
                        fontSize:10, fontWeight:700, letterSpacing:1.3, textTransform:'uppercase', userSelect:'none',
                        color:isSorted||hasFilter?accent:'#475569',
                        borderBottom:`1px solid ${isSorted?'#f9731644':'#1e293b'}` }}>
                        <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}>
                          {c.sortable
                            ? <span onClick={() => handleSort(c.key)}
                                style={{ cursor:'pointer', display:'inline-flex', alignItems:'center', gap:3,
                                  padding:'2px 4px', borderRadius:4, background:isSorted?'#f9731614':'transparent' }}
                                onMouseEnter={e => { e.currentTarget.style.background='#f9731620'; }}
                                onMouseLeave={e => { e.currentTarget.style.background=isSorted?'#f9731614':'transparent'; }}>
                                {c.label}
                                <span style={{ fontSize:9, color:isSorted?accent:'#334155' }}>
                                  {isSorted ? (sortDir==='asc'?'↑':'↓') : '↕'}
                                </span>
                              </span>
                            : <span style={{ padding:'2px 4px' }}>{c.label}</span>}
                          {c.filterable && filterValues[c.key] && (
                            <ColFilter col={c.label} values={filterValues[c.key]} active={colFilters[c.key]||'All'}
                              onChange={v => setColFilters(prev => ({ ...prev, [c.key]:v }))} color={accent} />
                          )}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {processed.length === 0 && (
                  <tr><td colSpan={DRILL_COLS.length}
                    style={{ textAlign:'center', padding:'24px 10px', color:'#334155', fontSize:13 }}>
                    No records match your filters.
                  </td></tr>
                )}
                {processed.map((r, i) => {
                  const acc  = SRC_COLOR[r._src] || '#38bdf8';
                  const desc = r.shortdesc || r.subject || r.eventType || '—';
                  return (
                    <tr key={r.id || i} onClick={() => onOpenDetail(r)}
                      style={{ borderTop:'1px solid #0f1e30', cursor:'pointer',
                        background:i%2===0?'transparent':'#060d18', transition:'background .1s' }}
                      onMouseEnter={e => { e.currentTarget.style.background=`${acc}11`; }}
                      onMouseLeave={e => { e.currentTarget.style.background=i%2===0?'transparent':'#060d18'; }}>
                      <td style={{ padding:'9px 10px' }}><SrcChip src={r._src} /></td>
                      <td style={{ padding:'9px 10px', fontSize:12, color:'#94a3b8', fontFamily:"'JetBrains Mono',monospace", whiteSpace:'nowrap' }}>{r.id}</td>
                      <td style={{ padding:'9px 10px', fontSize:12, color:'#64748b', whiteSpace:'nowrap' }}>{r.date}</td>
                      <td style={{ padding:'9px 10px', fontSize:12, color:'#94a3b8', whiteSpace:'nowrap', maxWidth:140, overflow:'hidden', textOverflow:'ellipsis' }}>{r.location}</td>
                      <td style={{ padding:'9px 10px', fontSize:12, color:'#cbd5e1', whiteSpace:'nowrap', maxWidth:150, overflow:'hidden', textOverflow:'ellipsis' }}>{r.asset}</td>
                      <td style={{ padding:'9px 10px' }}><Badge status={r.status} /></td>
                      <td style={{ padding:'9px 10px' }}>
                        {r._src === 'PPM'
                          ? <><MiniBar v={r.completion} color="#34d399"/><span style={{ marginLeft:6, fontSize:11, color:'#64748b' }}>{r.completion}%</span></>
                          : <PriDot p={r.priority} />}
                      </td>
                      <td style={{ padding:'9px 10px', fontSize:12, color:'#64748b', maxWidth:230, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }} title={desc}>{desc}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop:10, fontSize:10, color:'#1e3a5f', display:'flex', gap:16 }}>
            <span>↑↓ Click column to sort</span>
            <span>⌄ Column filter</span>
            <span>💡 Click row for full detail</span>
          </div>
        </div>
      </td>
    </tr>
  );
}

// ─── Hotspot Panel ─────────────────────────────────────────────────────────────
function HotspotPanel({ cwo, cases, ppm, serviceFilter }) {
  const [dim,         setDim]         = useState('location');
  const [expandedRow, setExpandedRow] = useState(null);
  const [modalRec,    setModalRec]    = useState(null);
  const [modalType,   setModalType]   = useState(null);
  const [dateFrom,    setDateFrom]    = useState('');
  const [dateTo,      setDateTo]      = useState('');

  const DIM_OPTS = [
    { key:'location',    label:'Location'    },
    { key:'eventType',   label:'Event Type'  },
    { key:'problemType', label:'Problem Type'},
    { key:'asset',       label:'Asset'       },
  ];

  const tagged = useMemo(() => {
    const tag = (arr, src) => arr.map(r => ({ ...r, _src:src, _service:classifyService(r) }));
    let all = [...tag(cwo,'CWO'), ...tag(cases,'Case'), ...tag(ppm,'PPM')];
    if (serviceFilter !== 'ALL') all = all.filter(r => r._service === serviceFilter);
    if (dateFrom) all = all.filter(r => parseDateToISO(r.date) >= dateFrom);
    if (dateTo)   all = all.filter(r => parseDateToISO(r.date) <= dateTo);
    return all;
  }, [cwo, cases, ppm, serviceFilter, dateFrom, dateTo]);

  const groups = useMemo(() => {
    const map = {};
    tagged.forEach(r => {
      const key = r[dim] || 'Unknown';
      if (!map[key]) map[key] = { key, CWO:0, Case:0, PPM:0, total:0, records:[] };
      map[key][r._src]++;
      map[key].total++;
      map[key].records.push(r);
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [tagged, dim]);

  const maxTotal = groups[0]?.total || 1;
  const THRESH   = 2;

  const openDetail = r => { setModalRec(r); setModalType(r._src === 'Case' ? 'Cases' : r._src); };

  return (
    <>
      <div style={{ display:'flex', gap:8, marginBottom:16, flexWrap:'wrap', alignItems:'center' }}>
        <span style={{ fontSize:12, color:'#475569', fontWeight:700 }}>GROUP BY:</span>
        {DIM_OPTS.map(d => (
          <button key={d.key} onClick={() => { setDim(d.key); setExpandedRow(null); }}
            style={{ padding:'6px 14px', borderRadius:8, border:'none', cursor:'pointer', fontSize:12, fontWeight:700,
              background:dim===d.key?'#f97316':'#1e293b', color:dim===d.key?'#0f172a':'#94a3b8', transition:'all .15s' }}>
            {d.label}
          </button>
        ))}

        {/* ── Date range picker ── */}
        <div style={{ display:'flex', alignItems:'center', gap:6, background:'#080f1a',
          border:`1.5px solid ${(dateFrom||dateTo)?'#f97316':'#1e293b'}`, borderRadius:8, padding:'4px 10px',
          boxShadow:(dateFrom||dateTo)?'0 0 10px #f9731622':'none', transition:'all .2s' }}>
          <span style={{ fontSize:11, color:'#475569', fontWeight:600 }}>From</span>
          <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setExpandedRow(null); }}
            style={{ background:'none', border:'none', color:'#e2e8f0', fontSize:12,
              outline:'none', fontFamily:"'JetBrains Mono',monospace", cursor:'pointer' }} />
          <span style={{ fontSize:11, color:'#475569', fontWeight:600 }}>To</span>
          <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setExpandedRow(null); }}
            style={{ background:'none', border:'none', color:'#e2e8f0', fontSize:12,
              outline:'none', fontFamily:"'JetBrains Mono',monospace", cursor:'pointer' }} />
          {(dateFrom || dateTo) && (
            <button onClick={() => { setDateFrom(''); setDateTo(''); setExpandedRow(null); }}
              style={{ background:'none', border:'none', cursor:'pointer', color:'#f97316',
                fontSize:14, padding:'0 2px', lineHeight:1 }} title="Clear date filter">×</button>
          )}
        </div>

        <span style={{ marginLeft:'auto', fontSize:12, color:'#334155' }}>
          {serviceFilter !== 'ALL' && (
            <span style={{ color:serviceFilter==='Hard'?'#38bdf8':'#fb923c', fontWeight:700 }}>{serviceFilter} Service · </span>
          )}
          {(dateFrom || dateTo) && (
            <span style={{ color:'#f97316', fontWeight:700 }}>
              {dateFrom || '…'} → {dateTo || '…'} · 
            </span>
          )}
          {tagged.length} records · {groups.length} groups
        </span>
      </div>

      <div style={{ overflowX:'auto' }}>
        <table style={{ width:'100%', borderCollapse:'collapse' }}>
          <thead>
            <tr style={{ background:'#0a1628' }}>
              {['','#','Group','CWO','Cases','PPM','Total','Distribution'].map(h => (
                <th key={h} style={{ padding:'9px 12px', textAlign:'left', fontSize:10, fontWeight:700,
                  color:'#475569', textTransform:'uppercase', letterSpacing:1.5, whiteSpace:'nowrap' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((row, i) => {
              const isHot      = row.total >= THRESH;
              const isExpanded = expandedRow === row.key;
              return (
                <>
                  <tr key={row.key}
                    onClick={() => setExpandedRow(isExpanded ? null : row.key)}
                    style={{ borderTop:'1px solid #1e293b', cursor:'pointer', transition:'background .15s',
                      background:isExpanded?'#0d1f36':isHot&&i===0?'#1a0a0a':'transparent' }}
                    onMouseEnter={e => { if (!isExpanded) e.currentTarget.style.background='#0d1f2a'; }}
                    onMouseLeave={e => { e.currentTarget.style.background=isExpanded?'#0d1f36':isHot&&i===0?'#1a0a0a':'transparent'; }}>
                    <td style={{ padding:'11px 8px 11px 12px', width:24 }}>
                      <span style={{ fontSize:12, display:'inline-block', color:isExpanded?'#f97316':'#334155',
                        transition:'transform .2s', transform:isExpanded?'rotate(90deg)':'rotate(0deg)' }}>▶</span>
                    </td>
                    <td style={{ padding:'11px 12px', fontSize:11, color:'#475569', fontFamily:"'JetBrains Mono',monospace", width:32 }}>{i+1}</td>
                    <td style={{ padding:'11px 12px', fontSize:13, color:isHot?'#f87171':'#e2e8f0', fontWeight:isHot?700:400 }}>
                      <span style={{ display:'inline-flex', alignItems:'center', gap:7 }}>
                        {isHot && i===0 && <span>🔥</span>}
                        {isHot && i>0  && <span style={{ width:8, height:8, borderRadius:'50%', background:'#f97316', flexShrink:0 }} />}
                        {row.key}
                      </span>
                    </td>
                    <td style={{ padding:'11px 12px', fontFamily:"'JetBrains Mono',monospace", fontSize:13, color:'#38bdf8' }}>{row.CWO||0}</td>
                    <td style={{ padding:'11px 12px', fontFamily:"'JetBrains Mono',monospace", fontSize:13, color:'#a78bfa' }}>{row.Case||0}</td>
                    <td style={{ padding:'11px 12px', fontFamily:"'JetBrains Mono',monospace", fontSize:13, color:'#34d399' }}>{row.PPM||0}</td>
                    <td style={{ padding:'11px 12px', fontFamily:"'JetBrains Mono',monospace", fontSize:14, fontWeight:800, color:isHot?'#f87171':'#e2e8f0' }}>{row.total}</td>
                    <td style={{ padding:'11px 12px' }}>
                      <div style={{ display:'flex', gap:1 }}>
                        {row.CWO  > 0 && <div style={{ height:9, background:'#38bdf8', width:`${Math.max(2,(row.CWO /maxTotal)*110)}px`, borderRadius:'2px 0 0 2px' }} />}
                        {row.Case > 0 && <div style={{ height:9, background:'#a78bfa', width:`${Math.max(2,(row.Case/maxTotal)*110)}px` }} />}
                        {row.PPM  > 0 && <div style={{ height:9, background:'#34d399', width:`${Math.max(2,(row.PPM /maxTotal)*110)}px`, borderRadius:'0 2px 2px 0' }} />}
                      </div>
                    </td>
                  </tr>
                  {isExpanded && <HotspotDrillDown records={row.records} onOpenDetail={openDetail} />}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop:12, fontSize:11, color:'#334155', display:'flex', gap:16, flexWrap:'wrap' }}>
        <span><span style={{color:'#38bdf8'}}>■</span> CWO</span>
        <span><span style={{color:'#a78bfa'}}>■</span> Cases</span>
        <span><span style={{color:'#34d399'}}>■</span> PPM</span>
        <span>🔥 Top hotspot  ●  Other hotspots (≥{THRESH})</span>
        <span style={{color:'#f97316'}}>▶ Click row to expand</span>
      </div>
      {modalRec && (
        <DetailModal record={modalRec} type={modalType}
          onClose={() => { setModalRec(null); setModalType(null); }} />
      )}
    </>
  );
}

// ─── Empty State ───────────────────────────────────────────────────────────────
function EmptyState() {
  const p1Href = import.meta.env.BASE_URL || '/';
  return (
    <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
      minHeight:'60vh', textAlign:'center', gap:24, padding:40 }}>
      <div style={{ fontSize:64 }}>📂</div>
      <div>
        <div style={{ fontSize:22, fontWeight:800, color:'#e2e8f0', fontFamily:"'Syne',sans-serif", marginBottom:8 }}>
          No Data Loaded
        </div>
        <div style={{ fontSize:14, color:'#475569', maxWidth:400, lineHeight:1.7 }}>
          Upload your CWO, Cases, and PPM CSV files in <strong style={{color:'#38bdf8'}}>Process 1</strong>.
          Data is saved automatically and available here without re-uploading.
        </div>
      </div>
      <a href={p1Href}
        style={{ padding:'12px 28px', borderRadius:12, color:'#fff', fontWeight:700, fontSize:14,
          textDecoration:'none', background:'linear-gradient(135deg,#0ea5e9,#7c3aed)',
          boxShadow:'0 4px 20px rgba(14,165,233,.4)' }}>
        ← Go to Report Generator (Process 1)
      </a>
    </div>
  );
}

// ─── Cache Banner ──────────────────────────────────────────────────────────────
function CacheBanner({ meta, onClear }) {
  if (!meta) return null;
  const p1Href   = import.meta.env.BASE_URL || '/';
  const fromGH   = meta.source === 'github';
  const d        = new Date(meta.savedAt);
  const label    = `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}`;
  return (
    <div style={{ background:'#0f172a', border:`1px solid ${fromGH ? '#1e3a5f' : '#1e3a5f'}`, borderRadius:12,
      padding:'10px 18px', marginBottom:16, display:'flex', alignItems:'center', gap:12, flexWrap:'wrap', fontSize:12 }}>
      {fromGH
        ? <span style={{ color:'#58a6ff', fontWeight:700 }}>☁️ Data loaded from GitHub</span>
        : <span style={{ color:'#34d399', fontWeight:700 }}>✓ Data loaded from cache</span>}
      <span style={{ color:'#475569' }}>
        Saved: <span style={{ color:'#94a3b8', fontFamily:"'JetBrains Mono',monospace" }}>{label}</span>
      </span>
      <span style={{ color:'#475569' }}>
        CWO: <b style={{color:'#38bdf8'}}>{meta.counts.cwo}</b> ·
        Cases: <b style={{color:'#a78bfa'}}>{meta.counts.cases}</b> ·
        PPM: <b style={{color:'#34d399'}}>{meta.counts.ppm}</b>
      </span>
      <div style={{ marginLeft:'auto', display:'flex', gap:8 }}>
        <a href={p1Href}
          style={{ padding:'5px 14px', borderRadius:8, background:'#1e293b', color:'#38bdf8',
            fontSize:11, fontWeight:700, textDecoration:'none', border:'1px solid #1e3a5f' }}>
          ← Load New CSV
        </a>
        <button onClick={onClear}
          style={{ padding:'5px 14px', borderRadius:8, background:'#1a0a0a', color:'#f87171',
            fontSize:11, fontWeight:700, border:'1px solid #450a0a', cursor:'pointer' }}>
          Clear Cache
        </button>
      </div>
    </div>
  );
}

// ─── Main DashboardApp ─────────────────────────────────────────────────────────
export default function DashboardApp() {
  const [cacheData, setCacheData] = useState(null);
  const [loading,   setLoading]   = useState(true);

  useEffect(() => {
    // loadFromCache is async (IndexedDB)
    loadFromCache().then(raw => {
      if (raw) {
        // Step 1: normalize raw Mozart rows to internal keys
        const normalized = {
          CWO:   raw.cwo.map(r   => normalizeRow(r, CWO_MAP)),
          Cases: raw.cases.map(r => normalizeRow(r, CASES_MAP)),
          PPM:   raw.ppm.map(r   => normalizeRow(r, PPM_MAP)),
        };
        // Step 2: enrich IDs → human labels using master data
        const enriched = enrichAll(normalized, raw.master || {});
        setCacheData({
          cwo:    enriched.CWO,
          cases:  enriched.Cases,
          ppm:    enriched.PPM,
          master: raw.master || {},
          meta:   raw.meta,
        });
      }
      setLoading(false);
    }).catch(e => { console.error(e); setLoading(false); });
  }, []);

  const handleClearCache = () => { clearCache().then(() => setCacheData(null)); };

  const [mainTab,       setMainTab]       = useState('CWO');
  const [selected,      setSelected]      = useState(null);
  const [search,        setSearch]        = useState('');
  const [dateFrom,      setDateFrom]      = useState('');
  const [dateTo,        setDateTo]        = useState('');
  const [sortCol,       setSortCol]       = useState(null);
  const [sortDir,       setSortDir]       = useState('asc');
  const [colFilters,    setColFilters]    = useState({});
  const [serviceFilter, setServiceFilter] = useState('ALL');

  const RAW = useMemo(() => {
    if (!cacheData) return { CWO:[], Cases:[], PPM:[] };
    return {
      CWO:   cacheData.cwo.map(r   => ({ ...r, _service:classifyService(r) })),
      Cases: cacheData.cases.map(r => ({ ...r, _service:classifyService(r) })),
      PPM:   cacheData.ppm.map(r   => ({ ...r, _service:classifyService(r) })),
    };
  }, [cacheData]);

  const color = TAB_META[mainTab]?.color || '#38bdf8';

  const COLS = useMemo(() => ({
    CWO: [
      { key:'id',          label:'ID',            sortable:true, filterable:false },
      { key:'date',        label:'Date',          sortable:true, filterable:false },
      { key:'location',    label:'Location',      sortable:true, filterable:true  },
      { key:'eventType',   label:'Event Type',    sortable:true, filterable:true  },
      { key:'problemType', label:'Problem Type',  sortable:true, filterable:true  },
      { key:'asset',       label:'Asset',         sortable:true, filterable:true  },
      { key:'_service',    label:'Service',       sortable:true, filterable:false },
      { key:'priority',    label:'Priority',      sortable:true, filterable:true  },
      { key:'status',      label:'Status',        sortable:true, filterable:true  },
      { key:'shortdesc',   label:'Short Desc',    sortable:false,filterable:false },
      { key:'resolution',  label:'Resolution',    sortable:false,filterable:false },
      { key:'technician',  label:'Technician',    sortable:true, filterable:true  },
    ],
    Cases: [
      { key:'id',                label:'ID',                 sortable:true, filterable:false },
      { key:'date',              label:'Date',               sortable:true, filterable:false },
      { key:'location',          label:'Location',           sortable:true, filterable:true  },
      { key:'eventType',         label:'Event Type',         sortable:true, filterable:true  },
      { key:'problemType',       label:'Problem Type',       sortable:true, filterable:true  },
      { key:'asset',             label:'Asset',              sortable:true, filterable:true  },
      { key:'_service',          label:'Service',            sortable:true, filterable:false },
      { key:'type',              label:'Type',               sortable:true, filterable:true  },
      { key:'priority',          label:'Priority',           sortable:true, filterable:true  },
      { key:'status',            label:'Status',             sortable:true, filterable:true  },
      { key:'subject',           label:'Subject',            sortable:false,filterable:false },
      { key:'description',       label:'Description',        sortable:false,filterable:false },
      { key:'completioncomment', label:'Completion Comment', sortable:false,filterable:false },
      { key:'closurecomment',    label:'Closure Comment',    sortable:false,filterable:false },
      { key:'raisedBy',          label:'Raised By',          sortable:true, filterable:true  },
    ],
    PPM: [
      { key:'id',         label:'ID',         sortable:true, filterable:false },
      { key:'date',       label:'Date',       sortable:true, filterable:false },
      { key:'location',   label:'Location',   sortable:true, filterable:true  },
      { key:'eventType',  label:'Event Type', sortable:true, filterable:true  },
      { key:'asset',      label:'Asset',      sortable:true, filterable:true  },
      { key:'_service',   label:'Service',    sortable:true, filterable:false },
      { key:'frequency',  label:'Frequency',  sortable:true, filterable:true  },
      { key:'status',     label:'Status',     sortable:true, filterable:true  },
      { key:'completion', label:'Completion', sortable:true, filterable:false },
      { key:'technician', label:'Technician', sortable:true, filterable:true  },
    ],
  }), []);

  const cols = COLS[mainTab] || [];

  const filterValues = useMemo(() => {
    const raw = RAW[mainTab] || [];
    const out = {};
    cols.filter(c => c.filterable).forEach(c => {
      out[c.key] = [...new Set(raw.map(r => r[c.key]).filter(Boolean))].sort();
    });
    return out;
  }, [mainTab, cols, RAW]);

  const baseData = useMemo(() => {
    const d = RAW[mainTab] || [];
    return serviceFilter === 'ALL' ? d : d.filter(r => r._service === serviceFilter);
  }, [mainTab, serviceFilter, RAW]);

  const filtered = useMemo(() => {
    let rows = baseData;
    if (dateFrom) rows = rows.filter(r => parseDateToISO(r.date) >= dateFrom);
    if (dateTo)   rows = rows.filter(r => parseDateToISO(r.date) <= dateTo);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(q)));
    }
    Object.entries(colFilters).forEach(([k, v]) => {
      if (v && v !== 'All') rows = rows.filter(r => r[k] === v);
    });
    if (sortCol) {
      rows = [...rows].sort((a, b) => {
        const av = String(a[sortCol] ?? '').toLowerCase();
        const bv = String(b[sortCol] ?? '').toLowerCase();
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return rows;
  }, [baseData, dateFrom, dateTo, search, colFilters, sortCol, sortDir]);

  const handleSort = key => {
    if (sortCol === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortCol(key); setSortDir('asc'); }
  };

  const resetFilters = () => { setSearch(''); setDateFrom(''); setDateTo(''); setColFilters({}); setSortCol(null); };
  const activeFilterCount = Object.values(colFilters).filter(v => v && v !== 'All').length
    + (dateFrom?1:0) + (dateTo?1:0) + (search?1:0);

  const kTotal  = baseData.length;
  const kClosed = baseData.filter(r => r.status==='Closed'||r.status==='Completed').length;
  const kOpen   = baseData.filter(r => r.status==='Open'||r.status==='Scheduled'||r.status==='Overdue').length;
  const kInProg = baseData.filter(r => r.status==='In Progress').length;

  const renderCell = (row, colKey) => {
    if (colKey === 'status')     return <Badge status={row[colKey]} />;
    if (colKey === 'priority')   return <PriDot p={row[colKey]} />;
    if (colKey === '_service')   return (
      <span style={{ color:row._service==='Soft'?'#fb923c':'#38bdf8', fontSize:11, fontWeight:700 }}>
        {row._service==='Soft'?'🧹 Soft':'⚙️ Hard'}
      </span>
    );
    if (colKey === 'completion') return (
      <><MiniBar v={row[colKey]} color={color}/><span style={{marginLeft:6,fontSize:11,color:'#64748b'}}>{row[colKey]}%</span></>
    );
    const val = row[colKey];
    if (!val) return <span style={{ color:'#334155', fontStyle:'italic', fontSize:11 }}>—</span>;
    const TEXT_COLS = ['shortdesc','resolution','description','completioncomment','closurecomment','subject'];
    if (TEXT_COLS.includes(colKey))
      return <span style={{ color:'#94a3b8', fontSize:12, maxWidth:240, whiteSpace:'nowrap',
        overflow:'hidden', textOverflow:'ellipsis', display:'inline-block' }} title={String(val)}>{String(val)}</span>;
    return String(val);
  };

  if (loading) return (
    <div style={{ fontFamily:"'Outfit',sans-serif", background:'#080f1a', minHeight:'100vh',
      display:'flex', alignItems:'center', justifyContent:'center', color:'#475569' }}>
      Loading…
    </div>
  );

  return (
    <div style={{ fontFamily:"'Outfit',system-ui,sans-serif", background:'#080f1a', minHeight:'100vh',
      padding:'20px 20px 40px', color:'#e2e8f0' }}>

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', gap:14, marginBottom:16 }}>
        <div style={{ background:'linear-gradient(135deg,#0ea5e9,#7c3aed)', borderRadius:14, width:46, height:46,
          display:'flex', alignItems:'center', justifyContent:'center', fontSize:24, flexShrink:0,
          boxShadow:'0 0 20px #0ea5e944' }}>🏢</div>
        <div>
          <div style={{ fontSize:22, fontWeight:800, color:'#f1f5f9', fontFamily:"'Syne',sans-serif", letterSpacing:'-0.5px' }}>
            PARQ Interactive Dashboard
          </div>
          <div style={{ fontSize:12, color:'#475569', marginTop:1 }}>JLL Smart City OB · JOB152 · Process 2</div>
        </div>
      </div>

      <CacheBanner meta={cacheData?.meta} onClear={handleClearCache} />

      {!cacheData && <EmptyState />}

      {cacheData && (
        <>
          {/* Service filter */}
          <div style={{ display:'flex', gap:8, marginBottom:16, alignItems:'center', background:'#0f172a',
            borderRadius:12, padding:'10px 16px', border:'1px solid #1e293b' }}>
            <span style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:1.5, marginRight:4 }}>Service:</span>
            {[
              { key:'ALL',  label:'All Services', icon:'🌐', color:'#94a3b8' },
              { key:'Hard', label:'Hard Service',  icon:'⚙️', color:'#38bdf8' },
              { key:'Soft', label:'Soft Service',  icon:'🧹', color:'#fb923c' },
            ].map(s => (
              <button key={s.key} onClick={() => setServiceFilter(s.key)}
                style={{ padding:'7px 16px', borderRadius:8, cursor:'pointer', fontSize:13, fontWeight:700,
                  border:`1.5px solid ${serviceFilter===s.key?s.color:'#1e293b'}`,
                  background:serviceFilter===s.key?`${s.color}22`:'transparent',
                  color:serviceFilter===s.key?s.color:'#475569', transition:'all .2s',
                  boxShadow:serviceFilter===s.key?`0 0 12px ${s.color}33`:'none' }}>
                {s.icon} {s.label}
              </button>
            ))}
            <div style={{ marginLeft:'auto', fontSize:11, color:'#334155' }}>
              {serviceFilter==='Hard' && <><span style={{color:'#38bdf8',fontWeight:700}}>⚙️ Engineering</span> · AHU, FCU, Pump, CCTV, Lift…</>}
              {serviceFilter==='Soft' && <><span style={{color:'#fb923c',fontWeight:700}}>🧹 Support</span> · Pest, Cleaning, Housekeeping, Security…</>}
              {serviceFilter==='ALL'  && 'Showing all service types'}
            </div>
          </div>

          {/* Tabs */}
          <div style={{ display:'flex', gap:6, marginBottom:20, flexWrap:'wrap' }}>
            {['CWO','Cases','PPM','Hotspot'].map(key => {
              const meta   = key==='Hotspot' ? { color:'#f97316', icon:'🔥' } : TAB_META[key];
              const active = mainTab === key;
              return (
                <button key={key}
                  onClick={() => { setMainTab(key); setColFilters({}); setSortCol(null); setSearch(''); }}
                  style={{ padding:'9px 18px', borderRadius:10, cursor:'pointer', fontWeight:700, fontSize:13,
                    border:`1.5px solid ${active?meta.color:'#1e293b'}`,
                    background:active?`${meta.color}22`:'#0f172a', color:active?meta.color:'#475569',
                    transition:'all .2s', boxShadow:active?`0 0 16px ${meta.color}33`:'none' }}>
                  {meta.icon} {key}
                </button>
              );
            })}
          </div>

          {/* KPIs */}
          {mainTab !== 'Hotspot' && (
            <div style={{ display:'flex', gap:10, marginBottom:18, flexWrap:'wrap' }}>
              {[
                { label:'Total Records',      val:kTotal,  c:'#38bdf8', icon:'📊' },
                { label:'Closed / Completed', val:kClosed, c:'#34d399', icon:'✅', sub:`${kTotal?Math.round((kClosed/kTotal)*100):0}%` },
                { label:'In Progress',        val:kInProg, c:'#fbbf24', icon:'⚡' },
                { label:'Open / Scheduled',   val:kOpen,   c:'#a78bfa', icon:'🔵' },
              ].map(({ label, val, c, icon, sub }) => (
                <div key={label} style={{ background:'#0f172a', border:`1px solid ${c}33`, borderRadius:12,
                  padding:'14px 18px', flex:1, minWidth:120, boxShadow:`0 2px 12px ${c}11` }}>
                  <div style={{ fontSize:20 }}>{icon}</div>
                  <div style={{ fontSize:28, fontWeight:800, color:c, fontFamily:"'JetBrains Mono',monospace", marginTop:2 }}>{val}</div>
                  <div style={{ fontSize:11, color:'#475569', fontWeight:600, marginTop:3, textTransform:'uppercase', letterSpacing:1 }}>{label}</div>
                  {sub && <div style={{ fontSize:11, color:c, marginTop:2 }}>{sub} rate</div>}
                </div>
              ))}
            </div>
          )}

          {/* Hotspot */}
          {mainTab === 'Hotspot' && (
            <div style={{ background:'#0f172a', borderRadius:16, padding:24, boxShadow:'0 2px 16px rgba(0,0,0,.4)' }}>
              <div style={{ fontSize:16, fontWeight:800, color:'#f97316', marginBottom:4, fontFamily:"'Syne',sans-serif" }}>🔥 Hotspot Analysis</div>
              <div style={{ fontSize:13, color:'#475569', marginBottom:20 }}>
                CWO + Cases + PPM grouped by dimension. Click any row to drill into individual records.
              </div>
              <HotspotPanel cwo={RAW.CWO} cases={RAW.Cases} ppm={RAW.PPM} serviceFilter={serviceFilter} />
            </div>
          )}

          {/* Data table */}
          {mainTab !== 'Hotspot' && (
            <div style={{ background:'#0f172a', borderRadius:16, boxShadow:'0 2px 24px rgba(0,0,0,.4)', overflow:'hidden' }}>
              {/* Toolbar */}
              <div style={{ padding:'14px 18px', borderBottom:'1px solid #1e293b', display:'flex', gap:10, flexWrap:'wrap', alignItems:'center' }}>
                {/* Search */}
                <div style={{ position:'relative', flex:'1 1 160px', minWidth:160 }}>
                  <span style={{ position:'absolute', left:12, top:'50%', transform:'translateY(-50%)', color:'#475569', pointerEvents:'none' }}>⌕</span>
                  <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search all fields…"
                    style={{ width:'100%', padding:'8px 12px 8px 32px', borderRadius:8, border:'1.5px solid #1e293b',
                      fontSize:13, background:'#080f1a', color:'#e2e8f0', outline:'none', fontFamily:'inherit', boxSizing:'border-box' }} />
                </div>

                {/* Date range inputs */}
                <div style={{ display:'flex', alignItems:'center', gap:6, background:'#080f1a',
                  border:`1.5px solid ${(dateFrom||dateTo)?color:'#1e293b'}`, borderRadius:8, padding:'4px 10px',
                  transition:'border-color .2s' }}>
                  <span style={{ fontSize:11, color:'#475569', fontWeight:600 }}>From</span>
                  <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                    style={{ background:'none', border:'none', color:'#e2e8f0', fontSize:12, outline:'none',
                      fontFamily:"'JetBrains Mono',monospace", cursor:'pointer', width:120 }} />
                  <span style={{ color:'#334155', fontSize:12 }}>→</span>
                  <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                    style={{ background:'none', border:'none', color:'#e2e8f0', fontSize:12, outline:'none',
                      fontFamily:"'JetBrains Mono',monospace", cursor:'pointer', width:120 }} />
                  {(dateFrom || dateTo) && (
                    <button onClick={() => { setDateFrom(''); setDateTo(''); }}
                      style={{ background:'none', border:'none', cursor:'pointer', color:'#64748b', fontSize:14, padding:'0 2px', lineHeight:1 }}
                      title="Clear date range">×</button>
                  )}
                </div>

                {/* Quick presets */}
                <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                  {DATE_PRESETS.map(p => {
                    const [pf, pt] = p.get();
                    const active = dateFrom === pf && dateTo === pt;
                    return (
                      <button key={p.label}
                        onClick={() => { setDateFrom(pf); setDateTo(pt); }}
                        style={{ padding:'5px 10px', borderRadius:6, border:`1px solid ${active?color:'#1e293b'}`,
                          cursor:'pointer', fontSize:11, fontWeight:active?700:500,
                          background:active?`${color}22`:'transparent',
                          color:active?color:'#475569', transition:'all .15s', whiteSpace:'nowrap' }}>
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                {/* Clear all filters */}
                {activeFilterCount > 0 && (
                  <button onClick={resetFilters}
                    style={{ padding:'7px 14px', borderRadius:8, border:'1px solid #f87171',
                      background:'#1a0a0a', color:'#f87171', fontSize:12, fontWeight:600, cursor:'pointer' }}>
                    ✕ Clear all ({activeFilterCount})
                  </button>
                )}

                {/* Record counter */}
                <span style={{ marginLeft:'auto', fontSize:12, color:'#475569', fontFamily:"'JetBrains Mono',monospace", whiteSpace:'nowrap' }}>
                  {filtered.length.toLocaleString()} / {baseData.length.toLocaleString()}
                </span>
              </div>

              {/* Table */}
              <div style={{ overflowX:'auto' }}>
                <table style={{ width:'100%', borderCollapse:'collapse' }}>
                  <thead>
                    <tr style={{ background:'#0a1628' }}>
                      {cols.map(c => {
                        const isSorted  = sortCol === c.key;
                        const hasFilter = colFilters[c.key] && colFilters[c.key] !== 'All';
                        return (
                          <th key={c.key} style={{ padding:'10px 12px', textAlign:'left', whiteSpace:'nowrap', fontSize:10,
                            fontWeight:700, color:isSorted||hasFilter?color:'#475569', textTransform:'uppercase',
                            letterSpacing:1.5, userSelect:'none' }}>
                            <span style={{ display:'inline-flex', alignItems:'center', gap:4 }}>
                              {c.sortable
                                ? <span onClick={() => handleSort(c.key)} style={{ cursor:'pointer', display:'inline-flex', alignItems:'center', gap:3 }}>
                                    {c.label}
                                    <span style={{ fontSize:10, color:isSorted?color:'#334155' }}>{isSorted?(sortDir==='asc'?'↑':'↓'):'↕'}</span>
                                  </span>
                                : c.label}
                              {c.filterable && filterValues[c.key] && (
                                <ColFilter col={c.label} values={filterValues[c.key]} active={colFilters[c.key]||'All'}
                                  onChange={v => setColFilters(prev => ({ ...prev, [c.key]:v }))} color={color} />
                              )}
                            </span>
                          </th>
                        );
                      })}
                      <th style={{ padding:'10px 8px', width:28 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 && (
                      <tr><td colSpan={cols.length+1} style={{ textAlign:'center', padding:50, color:'#334155', fontSize:14 }}>
                        No records match your filters.
                      </td></tr>
                    )}
                    {filtered.map((row, i) => (
                      <tr key={row.id || i} onClick={() => setSelected(row)}
                        style={{ borderTop:'1px solid #0f1e30', cursor:'pointer',
                          background:i%2===0?'transparent':'#080e1a', transition:'background .1s' }}
                        onMouseEnter={e => { e.currentTarget.style.background=`${color}11`; }}
                        onMouseLeave={e => { e.currentTarget.style.background=i%2===0?'transparent':'#080e1a'; }}>
                        {cols.map(c => (
                          <td key={c.key} style={{ padding:'10px 12px', fontSize:13, color:'#cbd5e1', whiteSpace:'nowrap', maxWidth:220, overflow:'hidden', textOverflow:'ellipsis' }}>
                            {renderCell(row, c.key)}
                          </td>
                        ))}
                        <td style={{ padding:'10px 6px', color:'#334155', textAlign:'center' }}>›</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ padding:'10px 18px', borderTop:'1px solid #1e293b', fontSize:11, color:'#334155', display:'flex', gap:16, flexWrap:'wrap' }}>
                <span>💡 Click row for full detail</span>
                <span>↑↓ Sort by column</span>
                <span>⌄ Column dropdown filter</span>
              </div>
            </div>
          )}

          <DetailModal record={selected} type={mainTab} onClose={() => setSelected(null)} />
        </>
      )}
    </div>
  );
}
