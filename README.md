# parq-dashboard-v2

**PARQ Operations Interactive Dashboard** — JLL Smart City OB · JOB152

A fully client-side Vite + React web app with two processes:

| Process | URL | Purpose |
|---|---|---|
| **Process 1** | `/` (index.html) | Upload CWO, Cases & PPM CSV files → saves to browser cache |
| **Process 2** | `/dashboard.html` | Interactive dashboard — reads cache, no re-upload needed |

Live: `https://khemmachat-m.github.io/parq-dashboard-v2/`

---

## Features

**Process 2 — Interactive Dashboard**
- 📊 KPI summary cards (Total, Closed, In Progress, Open)
- 🔧 CWO / 📋 Cases / 🗓 PPM tabs with full column display
  - CWO: Short Description, Resolution
  - Cases: Description, Completion Comment, Closure Comment
  - PPM: Completion % progress bar
- 🔍 Global search + date range picker
- ↑↓ Sortable column headers
- ⌄ Per-column dropdown filters
- ⚙️🧹 Global Hard / Soft service type filter
- 🔥 Hotspot Analysis tab — group CWO+Cases+PPM by Location / Event Type / Problem Type / Asset
  - ▶ Drill-down into each group's records
  - Drill-down has its own sort + per-column filters
- 💡 Click any row → full detail modal

**Data bridge**
- Process 1 parses CSVs via PapaParse and saves rows to `localStorage`
- Process 2 reads from `localStorage` — instant load, no re-upload needed
- Cache banner shows save timestamp and record counts
- "← Load New CSV" and "Clear Cache" controls always visible

---

## Setup

```bash
git clone https://github.com/khemmachat-m/parq-dashboard-v2.git
cd parq-dashboard-v2
npm install
npm run dev
```

Open `http://localhost:5173/parq-dashboard-v2/` for Process 1.  
Open `http://localhost:5173/parq-dashboard-v2/dashboard.html` for Process 2.

---

## Field Mapping

If your Mozart CSV column headers differ from the defaults, edit the `*_MAP`
constants near the top of `src/DashboardApp.jsx`:

```js
export const CWO_MAP = {
  id:          'WO_Number',       // ← change to your actual Mozart column name
  date:        'Created_Date',
  location:    'LocationDesc',
  // ...
};
```

---

## Deploy

Push to `main` — GitHub Actions builds and deploys automatically via `.github/workflows/deploy.yml`.

---

## Tech stack

- Vite 5 + React 18
- PapaParse (CSV parsing)
- localStorage (data bridge between Process 1 and 2)
- Vanilla inline styles (no CSS framework dependency)
- GitHub Actions → GitHub Pages
