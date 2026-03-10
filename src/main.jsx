/**
 * main.jsx — Process 1: CSV Upload & Cache
 *
 * Section 1: Transaction files (CWO, Cases, PPM)
 * Section 2: Master Data files (Assets, Locations, Event Types, etc.)
 *
 * Uses IndexedDB via csvCache.js — no 5MB storage limit.
 */
import { createRoot } from 'react-dom/client';
import { useState, useCallback } from 'react';
import Papa from 'papaparse';
import { saveToCache } from './csvCache.js';

// ─── GitHub config ─────────────────────────────────────────────────────────────
const GH_OWNER  = 'Khemmachat-m';
const GH_REPO   = 'parq-dashboard';
const GH_BRANCH = 'main';
const GH_FOLDER = 'public/enriched';
const GH_FILES  = {
  cwo:   'PARQ_CWO_Enriched.csv',
  cases: 'PARQ_Case_Enriched.csv',
  ppm:   'PARQ_PPM_Enriched.csv',
};

function ghRawUrl(filename) {
  return `https://raw.githubusercontent.com/${GH_OWNER}/${GH_REPO}/${GH_BRANCH}/${GH_FOLDER}/${filename}`;
}

const parseCSVText = text =>
  new Promise((resolve, reject) => {
    Papa.parse(text, {
      header: true, skipEmptyLines: true,
      complete: r => resolve(r.data),
      error:    e => reject(e),
    });
  });

// ─── Master data definitions ──────────────────────────────────────────────────
const MASTER_DEFS = [
  { key:'priorities',        keywords:['priority','priorities'],                                        label:'Priorities',          icon:'🚦', color:'#fb923c', hint:'PriorityDesc / PriorityId'        },
  { key:'assets',            keywords:['asset','assets'],                                               label:'Assets',              icon:'⚙️', color:'#38bdf8', hint:'AssetDesc / AssetId'              },
  { key:'eventTypes',        keywords:['event_type','eventtype','event type','event_types'],            label:'Event Types',         icon:'📌', color:'#a78bfa', hint:'EventTypeDesc / EventTypeId'      },
  { key:'problemTypes',      keywords:['problem_type','problemtype','problem type','problem_types'],    label:'Problem Types',       icon:'🔍', color:'#f59e0b', hint:'ProblemTypeDesc / ProblemTypeId'  },
  { key:'locations',         keywords:['location','locations'],                                         label:'Locations',           icon:'📍', color:'#34d399', hint:'LocationDesc / LocationId'        },
  { key:'serviceCategories', keywords:['service_category','servicecategory','service cat','service_categories'], label:'Service Categories', icon:'🏷️', color:'#e879f9', hint:'ServiceCategoryDesc / Id'},
  { key:'frequencyTypes',    keywords:['frequency','freq_type','frequency_type','frequency_types'],     label:'Frequency Types',     icon:'🔁', color:'#67e8f9', hint:'FrequencyDesc / FrequencyId'      },
];

// ─── Auto-detection keywords ──────────────────────────────────────────────────
const TX_KEYWORDS = {
  cwo:   ['corrective', 'cwo', 'work_order', 'workorder'],
  cases: ['case', 'cases'],
  ppm:   ['ppm', 'preventive', 'planned'],
};

function detectTxType(filename) {
  const lower = filename.toLowerCase().replace(/[\s-]/g, '_');
  for (const [type, kws] of Object.entries(TX_KEYWORDS)) {
    if (kws.some(k => lower.includes(k))) return type;
  }
  return null;
}
function detectMasterType(filename) {
  const lower = filename.toLowerCase().replace(/[\s-]/g, '_');
  if (lower.includes('linkdata') || lower.includes('link_data')) return null;
  for (const def of MASTER_DEFS) {
    if (def.keywords.some(k => lower.includes(k))) return def.key;
  }
  return null;
}

// ─── CSV parsers ──────────────────────────────────────────────────────────────
const parseCSV = file =>
  new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: r => resolve(r.data),
      error:    e => reject(e),
    });
  });

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {
  page: {
    fontFamily: "'Outfit', system-ui, sans-serif",
    background: '#080f1a', minHeight: '100vh',
    padding: '32px 24px 60px', color: '#e2e8f0',
  },
  sectionTitle: (color = '#94a3b8') => ({
    fontSize: 11, fontWeight: 700, color,
    textTransform: 'uppercase', letterSpacing: 2,
    display: 'flex', alignItems: 'center', gap: 8, margin: 0,
  }),
  sectionBox: (accent) => ({
    background: '#0f172a', border: `1px solid ${accent}33`,
    borderRadius: 16, padding: '20px 20px 24px', marginBottom: 20,
  }),
  grid3: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
    gap: 12,
  },
  grid4: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
    gap: 10,
  },
  txZone: (active, done) => ({
    border: `2px dashed ${done ? '#34d399' : active ? '#38bdf8' : '#1e3a5f'}`,
    borderRadius: 14, padding: '28px 20px', textAlign: 'center',
    cursor: 'pointer', transition: 'all .2s',
    background: done ? '#064e3b22' : active ? '#0ea5e911' : 'transparent',
  }),
  masterZone: (active, done, color) => ({
    border: `1.5px dashed ${done ? '#34d399' : active ? color : '#1e3a5f'}`,
    borderRadius: 10, padding: '13px 14px', textAlign: 'left',
    cursor: 'pointer', transition: 'all .2s',
    background: done ? '#064e3b22' : active ? `${color}11` : 'transparent',
    display: 'flex', alignItems: 'center', gap: 10,
  }),
  btn: (color = '#0ea5e9', disabled = false) => ({
    padding: '12px 28px', borderRadius: 12, border: 'none',
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: 700, fontSize: 14, fontFamily: "'Outfit', sans-serif",
    background: disabled ? '#1e293b' : `linear-gradient(135deg, ${color}, ${color}cc)`,
    color: disabled ? '#475569' : '#fff',
    boxShadow: disabled ? 'none' : `0 4px 20px ${color}44`,
    transition: 'all .2s', opacity: disabled ? .5 : 1,
  }),
  tag: (c) => ({
    background: `${c}22`, color: c, borderRadius: 6,
    padding: '2px 10px', fontSize: 11, fontWeight: 700, letterSpacing: 1,
  }),
};

// ─── Transaction DropZone ─────────────────────────────────────────────────────
function TxDropZone({ id, label, icon, color, required, file, onFile }) {
  const [drag, setDrag] = useState(false);
  const drop = e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); };
  return (
    <div style={S.txZone(drag, !!file)}
      onDragOver={e => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={drop}
      onClick={() => document.getElementById(id).click()}>
      <input id={id} type="file" accept=".csv" style={{ display:'none' }}
        onChange={e => { if (e.target.files[0]) onFile(e.target.files[0]); }} />
      <div style={{ fontSize:32, marginBottom:8 }}>{file ? '✅' : icon}</div>
      <div style={{ fontSize:14, fontWeight:700, color:file?'#34d399':color, marginBottom:4 }}>
        {label} {!required && <span style={{ fontSize:11, color:'#475569', fontWeight:400 }}>(optional)</span>}
      </div>
      {file
        ? <div style={{ fontSize:12, color:'#34d399', marginTop:4 }}>📄 {file.name}<br />{(file.size/1024).toFixed(1)} KB</div>
        : <div style={{ fontSize:12, color:'#475569' }}>Drag & drop or click to browse<br />Mozart CSV export</div>}
    </div>
  );
}

// ─── Master DropZone ──────────────────────────────────────────────────────────
function MasterDropZone({ def, file, onFile }) {
  const [drag, setDrag] = useState(false);
  const id = `mfile-${def.key}`;
  const drop = e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); };
  return (
    <div style={S.masterZone(drag, !!file, def.color)}
      onDragOver={e => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={drop}
      onClick={() => document.getElementById(id).click()}>
      <input id={id} type="file" accept=".csv" style={{ display:'none' }}
        onChange={e => { if (e.target.files[0]) onFile(e.target.files[0]); }} />
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:13, fontWeight:700, color:file?'#34d399':def.color, marginBottom:2 }}>
          {def.icon} {def.label}
        </div>
        {file
          ? <div style={{ fontSize:11, color:'#34d399', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>📄 {file.name}</div>
          : <div style={{ fontSize:11, color:'#334155' }}>{def.hint}</div>}
      </div>
      <div style={{ fontSize:18, flexShrink:0 }}>
        {file ? '✅' : <span style={{ color:'#1e3a5f', fontSize:20 }}>+</span>}
      </div>
    </div>
  );
}

// ─── Collapsible section ──────────────────────────────────────────────────────
function Collapsible({ title, badge, color, defaultOpen=true, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={S.sectionBox(color)}>
      <div style={{ display:'flex', alignItems:'center', gap:10, cursor:'pointer', marginBottom: open ? 14 : 0 }}
        onClick={() => setOpen(o => !o)}>
        <div style={S.sectionTitle(color)}>{title}</div>
        {badge !== undefined && (
          <span style={{ background:`${color}22`, color, borderRadius:20, padding:'2px 10px', fontSize:11, fontWeight:700 }}>
            {badge}
          </span>
        )}
        <span style={{ marginLeft:'auto', color:'#334155', fontSize:13, transition:'transform .2s',
          display:'inline-block', transform: open?'rotate(90deg)':'rotate(0deg)' }}>▶</span>
      </div>
      {open && children}
    </div>
  );
}

// ─── Progress step indicator ──────────────────────────────────────────────────
function StepBar({ step }) {
  // step: 0=idle, 1=parsing, 2=saving, 3=done
  const steps = ['Upload Files', 'Parse CSV', 'Save to Cache', 'Ready'];
  return (
    <div style={{ display:'flex', gap:0, alignItems:'center', marginBottom:16 }}>
      {steps.map((s, i) => (
        <div key={s} style={{ display:'flex', alignItems:'center', flex: i < steps.length-1 ? '1 1 0' : 'none' }}>
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:4 }}>
            <div style={{ width:28, height:28, borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center',
              fontSize:12, fontWeight:800, flexShrink:0,
              background: step > i ? '#34d399' : step === i ? '#38bdf8' : '#1e293b',
              color: step >= i ? '#0f172a' : '#475569',
              boxShadow: step === i ? '0 0 12px #38bdf844' : 'none',
              transition:'all .3s' }}>
              {step > i ? '✓' : i+1}
            </div>
            <div style={{ fontSize:10, color: step >= i ? '#94a3b8' : '#334155', fontWeight:600, whiteSpace:'nowrap' }}>{s}</div>
          </div>
          {i < steps.length-1 && (
            <div style={{ flex:1, height:2, marginBottom:18, marginLeft:4, marginRight:4,
              background: step > i ? '#34d399' : '#1e293b', transition:'background .3s' }} />
          )}
        </div>
      ))}
    </div>
  );
}

// ─── Column preview ───────────────────────────────────────────────────────────
function ColPreview({ label, rows, color }) {
  if (!rows || rows.length === 0) return null;
  const cols = Object.keys(rows[0]);
  return (
    <div style={{ marginTop:14 }}>
      <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase',
        letterSpacing:1.5, marginBottom:6 }}>{label} · {rows.length} rows · columns detected</div>
      <div style={{ display:'flex', gap:5, flexWrap:'wrap' }}>
        {cols.slice(0,30).map(col => <span key={col} style={S.tag(color)}>{col}</span>)}
        {cols.length > 30 && <span style={{ fontSize:11, color:'#475569' }}>+{cols.length-30} more</span>}
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
function App() {
  const [txFiles,      setTxFilesState]   = useState({ cwo:null, cases:null, ppm:null });
  const [txParsed,     setTxParsed]       = useState({ cwo:null, cases:null, ppm:null });
  const [masterFiles,  setMasterFilesState] = useState({});
  const [masterParsed, setMasterParsed]   = useState({});

  // step: 'idle' | 'parsing' | 'saving' | 'done' | 'error'
  const [step,   setStep]   = useState('idle');
  const [error,  setError]  = useState('');
  const [counts, setCounts] = useState(null);

  // GitHub load state
  const [ghStep,  setGhStep]  = useState('idle'); // 'idle'|'loading'|'done'|'error'
  const [ghError, setGhError] = useState('');
  const [ghCounts,setGhCounts]= useState(null);

  const BASE         = import.meta.env.BASE_URL;
  const dashboardUrl = BASE + 'dashboard.html';

  // ── GitHub Load ───────────────────────────────────────────────────────────
  const loadFromGitHub = async () => {
    setGhStep('loading'); setGhError(''); setGhCounts(null);
    try {
      const results = await Promise.all(
        Object.entries(GH_FILES).map(async ([type, filename]) => {
          const res = await fetch(ghRawUrl(filename));
          if (!res.ok) {
            if (res.status === 404)
              throw new Error(`${filename} not found. Save it to GitHub from parq-dashboard first.`);
            throw new Error(`GitHub returned HTTP ${res.status} for ${filename}.`);
          }
          const text = await res.text();
          const rows = await parseCSVText(text);
          return [type, rows];
        })
      );
      const parsed = Object.fromEntries(results);
      await saveToCache({
        cwo:    parsed.cwo,
        cases:  parsed.cases,
        ppm:    parsed.ppm,
        master: {},
        source: 'github',
      });
      setGhCounts({ cwo: parsed.cwo.length, cases: parsed.cases.length, ppm: parsed.ppm.length });
      setGhStep('done');
    } catch (e) {
      setGhError(e?.message || String(e));
      setGhStep('error');
    }
  };

  // ── Step number for progress bar ─────────────────────────────────────────
  const stepNum = { idle:0, parsing:1, saving:2, done:3, error:0 }[step] ?? 0;

  // ── File handlers ─────────────────────────────────────────────────────────
  const setTxFile = (type, file) => {
    setTxFilesState(prev => ({ ...prev, [type]:file }));
    setTxParsed(prev => ({ ...prev, [type]:null }));
    if (step === 'done' || step === 'error') { setStep('idle'); setError(''); }
  };
  const setMasterFile = (key, file) => {
    setMasterFilesState(prev => ({ ...prev, [key]:file }));
    setMasterParsed(prev => ({ ...prev, [key]:null }));
    if (step === 'done' || step === 'error') { setStep('idle'); setError(''); }
  };

  // ── Page-level drop auto-detection ───────────────────────────────────────
  const handlePageDrop = useCallback(e => {
    e.preventDefault();
    [...e.dataTransfer.files].forEach(f => {
      const txType = detectTxType(f.name);
      if (txType) { setTxFile(txType, f); return; }
      const mType  = detectMasterType(f.name);
      if (mType)  setMasterFile(mType, f);
    });
  }, []);

  // ── Parse & save ─────────────────────────────────────────────────────────
  const handleProcess = async () => {
    if (!txFiles.cwo || !txFiles.cases) {
      setError('CWO and Cases CSV files are required.');
      return;
    }
    setError('');

    // Step 1 — Parse
    setStep('parsing');
    let cwoRows, casesRows, ppmRows;
    const masterResult = {};

    try {
      [cwoRows, casesRows, ppmRows] = await Promise.all([
        parseCSV(txFiles.cwo),
        parseCSV(txFiles.cases),
        txFiles.ppm ? parseCSV(txFiles.ppm) : Promise.resolve([]),
      ]);
      setTxParsed({ cwo:cwoRows, cases:casesRows, ppm:ppmRows });

      await Promise.all(
        MASTER_DEFS.filter(d => masterFiles[d.key]).map(async d => {
          masterResult[d.key] = await parseCSV(masterFiles[d.key]);
        })
      );
      setMasterParsed(masterResult);
    } catch (e) {
      setStep('error');
      setError(`CSV parse error: ${e?.message || String(e)}`);
      return;
    }

    // Step 2 — Save to IndexedDB
    setStep('saving');
    try {
      await saveToCache({ cwo:cwoRows, cases:casesRows, ppm:ppmRows, master:masterResult });
    } catch (e) {
      setStep('error');
      setError(`Storage error: ${e?.message || String(e)} — try clearing browser storage and retrying.`);
      return;
    }

    setCounts({
      cwo:    cwoRows.length,
      cases:  casesRows.length,
      ppm:    ppmRows.length,
      master: Object.fromEntries(Object.entries(masterResult).map(([k,v]) => [k, v.length])),
    });
    setStep('done');
  };

  const allRequired          = txFiles.cwo && txFiles.cases;
  const masterUploadedCount  = MASTER_DEFS.filter(d => masterFiles[d.key]).length;
  const masterParsedCount    = Object.keys(masterParsed).length;
  const isBusy               = step === 'parsing' || step === 'saving';

  return (
    <div style={S.page}
      onDragOver={e => e.preventDefault()}
      onDrop={handlePageDrop}>

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', gap:16, marginBottom:24 }}>
        <div style={{ background:'linear-gradient(135deg,#0ea5e9,#7c3aed)', borderRadius:14, width:52, height:52,
          display:'flex', alignItems:'center', justifyContent:'center', fontSize:26, flexShrink:0, boxShadow:'0 0 24px #0ea5e944' }}>🏢</div>
        <div>
          <div style={{ fontSize:24, fontWeight:800, color:'#f1f5f9', fontFamily:"'Syne',sans-serif", letterSpacing:'-0.5px' }}>
            PARQ Report Generator
          </div>
          <div style={{ fontSize:13, color:'#475569', marginTop:2 }}>JLL Smart City OB · JOB152 · Process 1 — Upload CSV Files</div>
        </div>
      </div>

      {/* Progress bar */}
      <StepBar step={stepNum} />

      {/* ─── GitHub Load Section ─────────────────────────────────────────── */}
      <div style={{ background:'#0f172a', border:'1px solid #1e3a5f', borderRadius:16,
        padding:'20px 20px 22px', marginBottom:20 }}>
        <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:12 }}>
          <div style={{ fontSize:11, fontWeight:700, color:'#58a6ff', textTransform:'uppercase',
            letterSpacing:2 }}>☁️ Load from GitHub</div>
          <span style={{ fontSize:12, color:'#334155' }}>
            · Fetches enriched CSVs saved by parq-dashboard · No file upload needed
          </span>
        </div>

        <div style={{ fontSize:12, color:'#475569', marginBottom:14, lineHeight:1.6 }}>
          Loads <code style={{ background:'#1e293b', padding:'1px 6px', borderRadius:4, color:'#94a3b8' }}>
            {GH_FILES.cwo}</code>, <code style={{ background:'#1e293b', padding:'1px 6px', borderRadius:4, color:'#94a3b8' }}>
            {GH_FILES.cases}</code>, and <code style={{ background:'#1e293b', padding:'1px 6px', borderRadius:4, color:'#94a3b8' }}>
            {GH_FILES.ppm}</code> from <strong style={{ color:'#94a3b8' }}>{GH_OWNER}/{GH_REPO}</strong> → <code style={{ background:'#1e293b', padding:'1px 6px', borderRadius:4, color:'#94a3b8' }}>{GH_FOLDER}/</code>
        </div>

        <div style={{ display:'flex', gap:12, alignItems:'center', flexWrap:'wrap' }}>
          <button
            style={{ padding:'11px 22px', borderRadius:10, border:'1.5px solid #1e3a5f',
              background: ghStep==='loading' ? '#1e293b' : '#161b22',
              color: ghStep==='loading' ? '#475569' : '#58a6ff',
              fontWeight:700, fontSize:13, cursor: ghStep==='loading' ? 'not-allowed' : 'pointer',
              transition:'all .2s', fontFamily:"'Outfit',sans-serif" }}
            disabled={ghStep === 'loading'}
            onClick={loadFromGitHub}>
            {ghStep === 'loading' ? '⏳ Loading from GitHub…' : '☁️ Load All Enriched CSVs'}
          </button>

          {ghStep === 'done' && ghCounts && (
            <>
              <span style={{ fontSize:12, color:'#34d399', fontWeight:600 }}>
                ✓ Loaded — CWO: <b>{ghCounts.cwo.toLocaleString()}</b> ·
                Cases: <b>{ghCounts.cases.toLocaleString()}</b> ·
                PPM: <b>{ghCounts.ppm.toLocaleString()}</b>
              </span>
              <a href={dashboardUrl}
                style={{ padding:'11px 22px', borderRadius:10, color:'#fff', fontWeight:700,
                  fontSize:13, textDecoration:'none', border:'none',
                  background:'linear-gradient(135deg,#58a6ff,#7c3aed)',
                  boxShadow:'0 4px 20px rgba(88,166,255,.35)' }}>
                Open Interactive Dashboard →
              </a>
            </>
          )}

          {ghStep === 'error' && ghError && (
            <div style={{ background:'#1a0808', border:'1px solid #7f1d1d', borderRadius:10,
              padding:'10px 16px', color:'#fca5a5', fontSize:13, maxWidth:560 }}>
              <strong>⚠ GitHub load failed:</strong> {ghError}
            </div>
          )}
        </div>
      </div>

      {/* Divider */}
      <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:20 }}>
        <div style={{ flex:1, height:1, background:'#1e293b' }} />
        <span style={{ fontSize:11, color:'#334155', fontWeight:700, textTransform:'uppercase', letterSpacing:2 }}>
          or upload files manually
        </span>
        <div style={{ flex:1, height:1, background:'#1e293b' }} />
      </div>
      <div style={S.sectionBox('#38bdf8')}>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:14 }}>
          <div style={S.sectionTitle('#38bdf8')}>📂 Transaction Files</div>
          <span style={{ fontSize:12, color:'#475569' }}>· CWO and Cases are required · PPM is optional</span>
        </div>
        <div style={S.grid3}>
          <TxDropZone id="tx-cwo"   label="Corrective Work Orders" icon="🔧" color="#38bdf8" required
            file={txFiles.cwo}   onFile={f => setTxFile('cwo', f)} />
          <TxDropZone id="tx-cases" label="Cases"                  icon="📋" color="#a78bfa" required
            file={txFiles.cases} onFile={f => setTxFile('cases', f)} />
          <TxDropZone id="tx-ppm"   label="PPM Work Orders"        icon="🗓" color="#34d399"
            file={txFiles.ppm}   onFile={f => setTxFile('ppm', f)} />
        </div>
      </div>

      {/* Section 2 — Master Data */}
      <Collapsible
        title="🗂 Master Data"
        badge={`${masterUploadedCount} / ${MASTER_DEFS.length} uploaded`}
        color="#f97316"
        defaultOpen={true}>
        <div style={{ fontSize:12, color:'#475569', marginBottom:12, lineHeight:1.6 }}>
          Upload Mozart master data tables to enrich transaction records with human-readable labels.
          All files are optional — upload only what you have. Master data persists in cache
          independently; re-uploading transaction files will not erase it.
        </div>
        <div style={S.grid4}>
          {MASTER_DEFS.map(def => (
            <MasterDropZone key={def.key} def={def}
              file={masterFiles[def.key] ?? null}
              onFile={f => setMasterFile(def.key, f)} />
          ))}
        </div>
      </Collapsible>

      {/* Actions */}
      <div style={{ display:'flex', gap:14, alignItems:'center', flexWrap:'wrap', marginBottom:24 }}>
        <button
          style={S.btn('#0ea5e9', !allRequired || isBusy)}
          disabled={!allRequired || isBusy}
          onClick={handleProcess}>
          {step === 'parsing' ? '⏳ Parsing CSV…'
           : step === 'saving'  ? '💾 Saving to cache…'
           : '⚡ Parse & Save Data'}
        </button>

        {step === 'done' && (
          <a href={dashboardUrl}
            style={{ ...S.btn('#7c3aed'), textDecoration:'none', display:'inline-block' }}>
            Open Interactive Dashboard →
          </a>
        )}

        {!allRequired && step === 'idle' && (
          <span style={{ fontSize:12, color:'#475569' }}>Upload CWO and Cases CSV files to continue</span>
        )}

        {step === 'error' && error && (
          <div style={{ background:'#1a0808', border:'1px solid #7f1d1d', borderRadius:10, padding:'10px 16px',
            color:'#fca5a5', fontSize:13, maxWidth:600 }}>
            <strong>⚠ Error:</strong> {error}
          </div>
        )}
      </div>

      {/* Saving spinner overlay hint */}
      {step === 'saving' && (
        <div style={{ background:'#0f172a', border:'1px solid #1e3a5f', borderRadius:12,
          padding:'14px 20px', marginBottom:20, fontSize:13, color:'#38bdf8', display:'flex', alignItems:'center', gap:10 }}>
          <span style={{ fontSize:20 }}>💾</span>
          Saving {counts ? '' : 'large dataset'} to browser IndexedDB cache — please wait, do not close this tab…
        </div>
      )}

      {/* Success Summary */}
      {step === 'done' && counts && (
        <div style={{ background:'#0f172a', border:'1px solid #1e293b', borderRadius:14, padding:24 }}>
          <div style={{ fontSize:14, fontWeight:700, color:'#34d399', marginBottom:16 }}>
            ✓ Data parsed and saved — ready in Interactive Dashboard
          </div>

          {/* Transaction counts */}
          <div style={{ marginBottom:8, fontSize:11, color:'#475569', fontWeight:700, textTransform:'uppercase', letterSpacing:1.5 }}>Transaction Data</div>
          <div style={{ display:'flex', gap:10, flexWrap:'wrap', marginBottom:20 }}>
            {[
              { label:'CWO Records',  val:counts.cwo,   c:'#38bdf8' },
              { label:'Case Records', val:counts.cases, c:'#a78bfa' },
              { label:'PPM Records',  val:counts.ppm,   c:'#34d399' },
            ].map(({ label, val, c }) => (
              <div key={label} style={{ background:'#1e293b', borderRadius:10, padding:'12px 20px' }}>
                <div style={{ fontSize:26, fontWeight:800, color:c, fontFamily:"'JetBrains Mono',monospace" }}>{val.toLocaleString()}</div>
                <div style={{ fontSize:11, color:'#475569', textTransform:'uppercase', letterSpacing:1 }}>{label}</div>
              </div>
            ))}
          </div>

          {/* Master data counts */}
          {masterParsedCount > 0 && (
            <>
              <div style={{ marginBottom:8, fontSize:11, color:'#475569', fontWeight:700, textTransform:'uppercase', letterSpacing:1.5 }}>Master Data</div>
              <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:20 }}>
                {MASTER_DEFS.filter(d => counts.master?.[d.key]).map(def => (
                  <div key={def.key} style={{ background:'#1e293b', borderRadius:10, padding:'10px 16px', display:'flex', alignItems:'center', gap:8 }}>
                    <span style={{ fontSize:18 }}>{def.icon}</span>
                    <div>
                      <div style={{ fontSize:18, fontWeight:800, color:def.color, fontFamily:"'JetBrains Mono',monospace" }}>{counts.master[def.key].toLocaleString()}</div>
                      <div style={{ fontSize:11, color:'#475569' }}>{def.label}</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Column previews */}
          <ColPreview label="CWO"   rows={txParsed.cwo}   color="#38bdf8" />
          <ColPreview label="Cases" rows={txParsed.cases} color="#a78bfa" />
          <ColPreview label="PPM"   rows={txParsed.ppm}   color="#34d399" />
          {MASTER_DEFS.filter(d => masterParsed[d.key]).map(def => (
            <ColPreview key={def.key} label={def.label} rows={masterParsed[def.key]} color={def.color} />
          ))}

          <div style={{ marginTop:20, fontSize:13, color:'#475569', lineHeight:1.7, borderTop:'1px solid #1e293b', paddingTop:16 }}>
            Data is stored in your browser's IndexedDB cache and will be available in the Interactive Dashboard
            without re-uploading — even after a page refresh. To update, re-upload files and click
            <strong style={{ color:'#e2e8f0' }}> Parse & Save Data</strong> again.
          </div>
        </div>
      )}

      <div style={{ marginTop:24, fontSize:12, color:'#1e3a5f', textAlign:'center' }}>
        Data never leaves your browser · All processing is client-side only · Powered by IndexedDB
      </div>
    </div>
  );
}

createRoot(document.getElementById('app')).render(<App />);
