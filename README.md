# Who Hires International Students?

An independent career lookup tool for UIUC international students exploring companies that appear in public CPT/OPT hiring records.

This project is not an official University of Illinois Urbana-Champaign product. It is not maintained, endorsed, sponsored, reviewed, or approved by UIUC, The Career Center, or International Student and Scholar Services. I built it as a personal visualization and search project to make public CPT/OPT company lists easier to explore, and I hope it helps other students start better-informed job searches.

## What this answers

- "I am in this major. Which employers have hired students like me for CPT or OPT?"
- "I am interested in this employer. Which majors show up in its CPT/OPT records?"

The site is intentionally a lookup tool, not a dashboard. It favors search, filters, compact lists, and drill-through from major to employer or employer to major.

## Data source and limitations

The source data comes from The Career Center page: [Companies that hired Illini with CPT/OPT status](https://www.careercenter.illinois.edu/international-students/companies).

The Career Center states that the lists are based on data made available by ISSS and that the current lists were last updated in February 2026.

Important limitations:

- Company recruiting and sponsorship policies can change at any time.
- A company appearing in the data does not guarantee it will sponsor, hire, interview, or accept applications from international students now.
- A company missing from the data may still be open to hiring international students.
- Counts represent rows in the published CPT/OPT lists, not offers, headcount, sponsorship commitments, or future hiring probability.
- Use this as a starting point, then verify directly with employers, job descriptions, recruiters, and official university resources.

## Tech stack

- Vite + TypeScript static site
- Build-time XLSX preprocessing
- Client-side JSON data
- Fuse.js fuzzy search
- GitHub Pages deployment

No backend is required.

## Local development

```bash
npm install
npm run build:data
npm run dev
```

## Build

```bash
npm run build
```

The build script reads the source spreadsheets in `data/source/`, cleans names conservatively, aggregates repeated rows, and writes `public/data.json`.

## Updating data

1. Download the current undergraduate and graduate Excel files from The Career Center source page.
2. Replace the files in `data/source/` while keeping these filenames:
   - `Undergrad_CPT_OPT_Spring2026.xlsx`
   - `Graduate_CPT_OPT_Spring2026.xlsx`
3. Run `npm run build`.
4. Review the generated site before publishing.

## Data cleaning approach

The preprocessing script:

- Trims extra spacing.
- Collapses repeated whitespace.
- Normalizes a small set of common brand casing variants.
- Merges only exact known employer aliases, such as minor legal-name or casing variants.
- Keeps source aliases available in the UI through small info markers when merged variants exist.

The goal is to make search easier without hiding how the source data was cleaned.
