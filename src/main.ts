import Fuse from "fuse.js";
import "./styles.css";

type Degree = "undergrad" | "grad";
type Authorization = "cpt" | "opt";
type ViewMode = "major" | "employer";
type FilterValue<T extends string> = "all" | T;

type DataRecord = {
  major: string;
  employer: string;
  degree: Degree;
  authorization: Authorization;
  count: number;
};

type SourceRow = {
  degree: Degree;
  authorization: Authorization;
  fileName: string;
  sheetName: string;
  rows: number;
};

type DataPayload = {
  schemaVersion: number;
  meta: {
    generatedAt: string;
    source: {
      title: string;
      url: string;
      officialLastUpdated: string;
      note: string;
    };
    totals: {
      hireRecords: number;
      aggregatedRecords: number;
      majors: number;
      employers: number;
      byDegree: Record<Degree, number>;
      byAuthorization: Record<Authorization, number>;
    };
    sourceRows: SourceRow[];
    cleaning: {
      employerAliasGroups: Record<string, string[]>;
      majorAliasGroups: Record<string, string[]>;
      rules: string[];
    };
  };
  records: DataRecord[];
};

type CompactDataPayload = {
  schemaVersion: number;
  meta: Omit<DataPayload["meta"], "cleaning"> & {
    cleaning: {
      employerAliasGroups: Array<[number, string[]]>;
      majorAliasGroups: Array<[number, string[]]>;
      rules: string[];
    };
  };
  majors: string[];
  employers: string[];
  records: string[];
};

type SearchableRecord = DataRecord & {
  majorSearch: string;
  employerSearch: string;
};

type NameCandidate = {
  name: string;
  search: string;
};

type Child = {
  name: string;
  count: number;
  cpt: number;
  opt: number;
  undergrad: number;
  grad: number;
};

type Group = Child & {
  children: Child[];
};

const DEGREE_LABEL: Record<FilterValue<Degree>, string> = {
  all: "All students",
  undergrad: "Undergrad",
  grad: "Grad",
};

const AUTHORIZATION_LABEL: Record<FilterValue<Authorization>, string> = {
  all: "All records",
  cpt: "CPT",
  opt: "OPT",
};
const DEGREE_VALUES: Degree[] = ["undergrad", "grad"];
const AUTHORIZATION_VALUES: Authorization[] = ["cpt", "opt"];

const state = {
  view: "major" as ViewMode,
  degree: "all" as FilterValue<Degree>,
  authorization: "all" as FilterValue<Authorization>,
  query: "",
  expanded: new Set<string>(),
};

let payload: DataPayload | null = null;
let renderQueued = false;
const appElement = document.querySelector<HTMLDivElement>("#app");
const numberFormatter = new Intl.NumberFormat("en-US");

if (!appElement) {
  throw new Error("Missing #app root.");
}

const appRoot: HTMLDivElement = appElement;

appRoot.addEventListener("click", handleClick);
appRoot.addEventListener("input", handleInput);

void boot();

async function boot(): Promise<void> {
  appRoot.innerHTML = `<main class="boot">Loading CPT/OPT records...</main>`;

  const response = await fetch(`${import.meta.env.BASE_URL}data.json`);

  if (!response.ok) {
    throw new Error(`Unable to load data.json: ${response.status}`);
  }

  payload = inflatePayload((await response.json()) as CompactDataPayload);
  render();
}

function inflatePayload(compact: CompactDataPayload): DataPayload {
  const employerAliasGroups = Object.fromEntries(
    compact.meta.cleaning.employerAliasGroups.map(([index, aliases]) => [
      compact.employers[index] ?? `Employer ${index}`,
      aliases,
    ]),
  );
  const majorAliasGroups = Object.fromEntries(
    compact.meta.cleaning.majorAliasGroups.map(([index, aliases]) => [
      compact.majors[index] ?? `Major ${index}`,
      aliases,
    ]),
  );

  return {
    schemaVersion: compact.schemaVersion,
    meta: {
      ...compact.meta,
      cleaning: {
        ...compact.meta.cleaning,
        employerAliasGroups,
        majorAliasGroups,
      },
    },
    records: compact.records.map((encoded) => {
      const [majorIndex, employerIndex, type, count] = encoded
        .split(".")
        .map((part) => Number.parseInt(part, 36));
      const degreeIndex = type >= 2 ? 1 : 0;
      const authorizationIndex = type % 2;

      return {
        major: compact.majors[majorIndex] ?? `Major ${majorIndex}`,
        employer: compact.employers[employerIndex] ?? `Employer ${employerIndex}`,
        degree: DEGREE_VALUES[degreeIndex],
        authorization: AUTHORIZATION_VALUES[authorizationIndex],
        count: count || 1,
      };
    }),
  };
}

function handleInput(event: Event): void {
  const target = event.target;

  if (!(target instanceof HTMLInputElement) || target.id !== "search") {
    return;
  }

  state.query = target.value;
  queueRender();
}

function handleClick(event: Event): void {
  const target = event.target;

  if (!(target instanceof Element)) {
    return;
  }

  const viewButton = target.closest<HTMLElement>("[data-view]");
  if (viewButton) {
    state.view = viewButton.dataset.view as ViewMode;
    state.expanded.clear();
    queueRender();
    return;
  }

  const degreeButton = target.closest<HTMLElement>("[data-degree]");
  if (degreeButton) {
    state.degree = degreeButton.dataset.degree as FilterValue<Degree>;
    state.expanded.clear();
    queueRender();
    return;
  }

  const authButton = target.closest<HTMLElement>("[data-authorization]");
  if (authButton) {
    state.authorization = authButton.dataset.authorization as FilterValue<Authorization>;
    state.expanded.clear();
    queueRender();
    return;
  }

  const clearButton = target.closest<HTMLElement>("[data-clear-search]");
  if (clearButton) {
    state.query = "";
    state.expanded.clear();
    queueRender(true);
    return;
  }

  const resetButton = target.closest<HTMLElement>("[data-reset]");
  if (resetButton) {
    state.query = "";
    state.degree = "all";
    state.authorization = "all";
    state.expanded.clear();
    queueRender(true);
    return;
  }

  const toggleButton = target.closest<HTMLElement>("[data-toggle]");
  if (toggleButton) {
    const id = toggleButton.dataset.toggle;

    if (!id) {
      return;
    }

    if (state.expanded.has(id)) {
      state.expanded.delete(id);
    } else {
      state.expanded.add(id);
    }

    queueRender();
    return;
  }

  const drillButton = target.closest<HTMLElement>("[data-drill-name]");
  if (drillButton) {
    const name = drillButton.dataset.drillName;
    const view = drillButton.dataset.drillView as ViewMode | undefined;

    if (!name || !view) {
      return;
    }

    state.view = view;
    state.query = name;
    state.expanded.clear();
    queueRender(true);
  }
}

function queueRender(focusSearch = false): void {
  if (renderQueued) {
    return;
  }

  renderQueued = true;
  window.requestAnimationFrame(() => {
    renderQueued = false;
    render(focusSearch);
  });
}

function render(focusSearch = false): void {
  if (!payload) {
    return;
  }

  const filtered = applyFilters(payload.records);
  const searched = applySearch(filtered, state.query);
  const groups = aggregate(searched, state.view);
  const stats = getStats(searched);
  const searchWasFocused = document.activeElement?.id === "search";
  const searchSelection =
    document.activeElement instanceof HTMLInputElement && document.activeElement.id === "search"
      ? document.activeElement.selectionStart
      : null;

  appRoot.innerHTML = `
    <div class="app-shell">
      ${renderHeader(payload)}
      <main class="workspace">
        ${renderControls(payload)}
        ${renderTabs()}
        ${renderStats(stats, payload)}
        ${groups.length > 0 ? renderGroups(groups) : renderEmpty(payload, filtered)}
      </main>
      ${renderFooter(payload)}
    </div>
  `;

  const search = document.querySelector<HTMLInputElement>("#search");

  if (search && (focusSearch || searchWasFocused)) {
    search.focus();
    const cursor = searchSelection ?? search.value.length;
    search.setSelectionRange(cursor, cursor);
  }
}

function renderHeader(data: DataPayload): string {
  return `
    <header class="masthead">
      <div class="masthead-inner">
        <a class="brand" href="${escapeAttr(import.meta.env.BASE_URL)}" aria-label="Home">
          <span class="brand-mark">WH</span>
          <span>
            <span class="brand-name">Who Hires International Students?</span>
            <span class="brand-subtitle">UIUC CPT/OPT lookup</span>
          </span>
        </a>
        <nav class="top-links" aria-label="Project links">
          <a href="#disclaimer">Disclaimer</a>
          <a href="${escapeAttr(data.meta.source.url)}" target="_blank" rel="noreferrer">Data source</a>
          <span>Last updated: ${escapeHtml(data.meta.source.officialLastUpdated)}</span>
        </nav>
      </div>
      <div class="notice" id="disclaimer">
        <strong>Independent project.</strong>
        Not official UIUC, not endorsed by The Career Center or ISSS. Company policies change; use this as a starting point and verify directly.
      </div>
    </header>
  `;
}

function renderControls(data: DataPayload): string {
  return `
    <section class="control-bar" aria-label="Search and filters">
      <div class="search-row">
        <label class="search-box" for="search">
          <span class="search-glyph" aria-hidden="true"></span>
          <input
            id="search"
            type="search"
            value="${escapeAttr(state.query)}"
            placeholder="Search major or employer..."
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <button class="ghost-button" type="button" data-clear-search ${state.query ? "" : "disabled"}>
          Clear
        </button>
      </div>
      <div class="filter-grid">
        ${renderSegmented("Degree", "degree", DEGREE_LABEL, state.degree, data.meta.totals.byDegree)}
        ${renderSegmented(
          "Record type",
          "authorization",
          AUTHORIZATION_LABEL,
          state.authorization,
          data.meta.totals.byAuthorization,
        )}
      </div>
    </section>
  `;
}

function renderSegmented<T extends string>(
  label: string,
  dataName: string,
  labels: Record<FilterValue<T>, string>,
  active: FilterValue<T>,
  counts: Partial<Record<T, number>>,
): string {
  const entries = Object.entries(labels) as Array<[FilterValue<T>, string]>;

  return `
    <div class="segmented-field">
      <span class="field-label">${escapeHtml(label)}</span>
      <div class="segmented" role="group" aria-label="${escapeAttr(label)}">
        ${entries
          .map(([key, text]) => {
            const valueCount =
              key === "all"
                ? Object.values(counts as Record<string, number | undefined>).reduce<number>(
                    (sum, value) => sum + Number(value ?? 0),
                    0,
                  )
                : Number(counts[key as T] ?? 0);

            return `
              <button
                type="button"
                class="${key === active ? "is-active" : ""}"
                data-${dataName}="${escapeAttr(key)}"
                aria-pressed="${key === active}"
              >
                <span>${escapeHtml(text)}</span>
                <span class="mini-count">${formatNumber(valueCount)}</span>
              </button>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function renderTabs(): string {
  return `
    <div class="tabs" role="tablist" aria-label="Browse mode">
      <button
        type="button"
        role="tab"
        data-view="major"
        aria-selected="${state.view === "major"}"
        class="${state.view === "major" ? "is-active" : ""}"
      >
        By Major
      </button>
      <button
        type="button"
        role="tab"
        data-view="employer"
        aria-selected="${state.view === "employer"}"
        class="${state.view === "employer" ? "is-active" : ""}"
      >
        By Employer
      </button>
    </div>
  `;
}

function renderStats(stats: ReturnType<typeof getStats>, data: DataPayload): string {
  const label =
    state.query.trim().length > 0
      ? `Matching ${state.view === "major" ? "major" : "employer"} view`
      : "Current view";

  return `
    <section class="stats-strip" aria-label="Result counts">
      <span>${escapeHtml(label)}</span>
      <strong>${formatNumber(stats.majors)}</strong><span>majors</span>
      <strong>${formatNumber(stats.employers)}</strong><span>employers</span>
      <strong>${formatNumber(stats.hireRecords)}</strong><span>hire records</span>
      <strong>${formatNumber(stats.pairs)}</strong><span>major/employer rows</span>
      <span class="source-total">${formatNumber(data.meta.totals.hireRecords)} source rows</span>
    </section>
  `;
}

function renderGroups(groups: Group[]): string {
  return `
    <section class="results" aria-label="Search results">
      ${groups.map((group, index) => renderGroup(group, index)).join("")}
    </section>
  `;
}

function renderGroup(group: Group, index: number): string {
  const id = `${state.view}:${group.name}`;
  const autoExpanded = state.query.trim() ? index < 20 : index === 0;
  const isExpanded = state.expanded.has(id) || autoExpanded;
  const visibleChildren = isExpanded ? group.children : group.children.slice(0, 5);
  const remaining = group.children.length - visibleChildren.length;
  const drillView: ViewMode = state.view === "major" ? "employer" : "major";

  return `
    <article class="result-group">
      <button class="group-row" type="button" data-toggle="${escapeAttr(id)}" aria-expanded="${isExpanded}">
        <span class="chevron" aria-hidden="true">${isExpanded ? "v" : ">"}</span>
        <span class="group-name">${escapeHtml(group.name)}${renderAliasMarker(group.name, state.view)}</span>
        <span class="breakdown">${renderMix(group)}</span>
        <span class="hire-count"><strong>${formatNumber(group.count)}</strong><span>hires</span></span>
      </button>
      <div class="child-list" ${isExpanded ? "" : "hidden"}>
        ${visibleChildren
          .map((child) => renderChild(child, drillView))
          .join("")}
        ${
          remaining > 0
            ? `<button class="more-row" type="button" data-toggle="${escapeAttr(id)}">Show ${formatNumber(
                remaining,
              )} more</button>`
            : ""
        }
      </div>
    </article>
  `;
}

function renderChild(child: Child, drillView: ViewMode): string {
  return `
    <button
      class="child-row"
      type="button"
      data-drill-view="${escapeAttr(drillView)}"
      data-drill-name="${escapeAttr(child.name)}"
      title="Open ${escapeAttr(child.name)} in ${drillView === "major" ? "major" : "employer"} view"
    >
      <span class="child-name">${escapeHtml(child.name)}${renderAliasMarker(child.name, drillView)}</span>
      <span class="child-mix">${renderMix(child)}</span>
      <span class="child-count">x${formatNumber(child.count)}</span>
    </button>
  `;
}

function renderMix(item: Child): string {
  const authParts = [
    item.cpt > 0 ? `CPT ${formatNumber(item.cpt)}` : "",
    item.opt > 0 ? `OPT ${formatNumber(item.opt)}` : "",
  ].filter(Boolean);
  const degreeParts = [
    item.undergrad > 0 ? `UG ${formatNumber(item.undergrad)}` : "",
    item.grad > 0 ? `Grad ${formatNumber(item.grad)}` : "",
  ].filter(Boolean);

  return [...authParts, ...degreeParts].map((part) => `<span>${escapeHtml(part)}</span>`).join("");
}

function renderAliasMarker(name: string, kind: ViewMode): string {
  if (!payload) {
    return "";
  }

  const aliases =
    kind === "major"
      ? payload.meta.cleaning.majorAliasGroups[name]
      : payload.meta.cleaning.employerAliasGroups[name];

  if (!aliases?.length) {
    return "";
  }

  const text = `Merged from: ${aliases.join(", ")}`;

  return `
    <span class="alias-marker" tabindex="0" aria-label="${escapeAttr(text)}">
      i
      <span class="alias-tooltip" role="tooltip">${escapeHtml(text)}</span>
    </span>
  `;
}

function renderEmpty(data: DataPayload, filteredWithoutSearch: SearchableRecord[]): string {
  const query = state.query.trim();
  const headline = query
    ? `No ${AUTHORIZATION_LABEL[state.authorization].toLowerCase()} matches for "${query}" in ${DEGREE_LABEL[
        state.degree
      ].toLowerCase()}.`
    : "No rows match the current filters.";
  const alternate = query ? getAlternateAvailability(data.records, query) : "";
  const filteredCount = filteredWithoutSearch.reduce((sum, record) => sum + record.count, 0);

  return `
    <section class="empty-state" aria-live="polite">
      <strong>${escapeHtml(headline)}</strong>
      <p>${escapeHtml(
        alternate ||
          `The current filters contain ${formatNumber(filteredCount)} source rows before search. Try a broader filter or clear the search.`,
      )}</p>
      <button type="button" class="solid-button" data-reset>Clear filters</button>
    </section>
  `;
}

function renderFooter(data: DataPayload): string {
  const generated = new Date(data.meta.generatedAt).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return `
    <footer class="site-footer">
      <div>
        <strong>Not official UIUC.</strong>
        Data from <a href="${escapeAttr(data.meta.source.url)}" target="_blank" rel="noreferrer">The Career Center CPT/OPT lists</a>.
        Company policies can change. Counts are source-list rows, not sponsorship guarantees.
      </div>
      <div>Data JSON generated ${escapeHtml(generated)}.</div>
    </footer>
  `;
}

function applyFilters(records: DataRecord[]): SearchableRecord[] {
  return records
    .filter((record) => state.degree === "all" || record.degree === state.degree)
    .filter((record) => state.authorization === "all" || record.authorization === state.authorization)
    .map(toSearchableRecord);
}

function applySearch(records: SearchableRecord[], query: string): SearchableRecord[] {
  return searchRecords(records, query);
}

function searchRecords(records: SearchableRecord[], query: string): SearchableRecord[] {
  const cleaned = normalizeSearch(query);

  if (!cleaned) {
    return records;
  }

  const directMatches = records.filter((record) => recordMatches(record, cleaned));

  if (directMatches.length > 0 || cleaned.length <= 4) {
    return directMatches;
  }

  const fuzzyNames = getFuzzyNameMatches(records, cleaned);

  if (fuzzyNames.size === 0) {
    return [];
  }

  return records.filter((record) => fuzzyNames.has(record.major) || fuzzyNames.has(record.employer));
}

function aggregate(records: DataRecord[], view: ViewMode): Group[] {
  const groups = new Map<string, Group & { childMap: Map<string, Child> }>();

  for (const record of records) {
    const groupName = view === "major" ? record.major : record.employer;
    const childName = view === "major" ? record.employer : record.major;
    const group =
      groups.get(groupName) ??
      ({
        name: groupName,
        count: 0,
        cpt: 0,
        opt: 0,
        undergrad: 0,
        grad: 0,
        children: [],
        childMap: new Map<string, Child>(),
      } satisfies Group & { childMap: Map<string, Child> });
    const child =
      group.childMap.get(childName) ??
      ({
        name: childName,
        count: 0,
        cpt: 0,
        opt: 0,
        undergrad: 0,
        grad: 0,
      } satisfies Child);

    addCounts(group, record);
    addCounts(child, record);
    group.childMap.set(childName, child);
    groups.set(groupName, group);
  }

  return [...groups.values()]
    .map(({ childMap, ...group }) => ({
      ...group,
      children: [...childMap.values()].sort(sortByCountThenName),
    }))
    .sort(sortByCountThenName);
}

function addCounts(target: Child, record: DataRecord): void {
  target.count += record.count;
  target[record.authorization] += record.count;
  target[record.degree] += record.count;
}

function sortByCountThenName(a: Child, b: Child): number {
  return b.count - a.count || a.name.localeCompare(b.name);
}

function toSearchableRecord(record: DataRecord): SearchableRecord {
  return {
    ...record,
    majorSearch: `${record.major} ${acronym(record.major)}`,
    employerSearch: `${record.employer} ${acronym(record.employer)}`,
  };
}

function acronym(value: string): string {
  return value
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part && !["and", "of", "the", "for", "in", "at"].includes(part.toLowerCase()))
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function getStats(records: DataRecord[]): {
  majors: number;
  employers: number;
  hireRecords: number;
  pairs: number;
} {
  return {
    majors: new Set(records.map((record) => record.major)).size,
    employers: new Set(records.map((record) => record.employer)).size,
    hireRecords: records.reduce((sum, record) => sum + record.count, 0),
    pairs: records.length,
  };
}

function getAlternateAvailability(records: DataRecord[], query: string): string {
  const searchable = records.map(toSearchableRecord);
  const matches = applySearchForRecords(searchable, query);

  if (!matches.length) {
    return "No rows in either source list match this spelling. Try a shorter company or major name.";
  }

  const counts = matches.reduce(
    (summary, record) => {
      summary.total += record.count;
      summary[record.authorization] += record.count;
      summary[record.degree] += record.count;
      return summary;
    },
    { total: 0, cpt: 0, opt: 0, undergrad: 0, grad: 0 },
  );

  const parts = [
    counts.cpt ? `${formatNumber(counts.cpt)} CPT` : "",
    counts.opt ? `${formatNumber(counts.opt)} OPT` : "",
    counts.undergrad ? `${formatNumber(counts.undergrad)} undergrad` : "",
    counts.grad ? `${formatNumber(counts.grad)} grad` : "",
  ].filter(Boolean);

  return `Found ${formatNumber(counts.total)} hire records outside this exact filter: ${parts.join(", ")}.`;
}

function applySearchForRecords(records: SearchableRecord[], query: string): SearchableRecord[] {
  return searchRecords(records, query);
}

function recordMatches(record: SearchableRecord, cleanedQuery: string): boolean {
  return (
    normalizeSearch(record.majorSearch).includes(cleanedQuery) ||
    normalizeSearch(record.employerSearch).includes(cleanedQuery)
  );
}

function normalizeSearch(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function getFuzzyNameMatches(records: SearchableRecord[], cleanedQuery: string): Set<string> {
  const seen = new Set<string>();
  const names: NameCandidate[] = [];

  for (const record of records) {
    for (const name of [record.major, record.employer]) {
      if (seen.has(name)) {
        continue;
      }

      seen.add(name);
      names.push({ name, search: normalizeSearch(name) });
    }
  }

  const fuse = new Fuse(names, {
    keys: ["search"],
    threshold: 0.36,
    ignoreLocation: true,
    includeScore: true,
    minMatchCharLength: 2,
  });

  return new Set(
    fuse
      .search(cleanedQuery)
      .filter((result) => isCloseNameMatch(result.item.search, cleanedQuery))
      .slice(0, 30)
      .map((result) => result.item.name),
  );
}

function isCloseNameMatch(searchValue: string, cleanedQuery: string): boolean {
  if (cleanedQuery.includes(" ")) {
    return false;
  }

  const compact = searchValue.replace(/[^a-z0-9]/g, "");
  const tokens = searchValue.split(/[^a-z0-9]+/).filter(Boolean);
  const maxDistance = cleanedQuery.length <= 5 ? 1 : 2;

  return [compact, ...tokens].some((candidate) => {
    return (
      candidate.length > 0 &&
      candidate[0] === cleanedQuery[0] &&
      Math.abs(candidate.length - cleanedQuery.length) <= maxDistance &&
      levenshteinDistance(candidate, cleanedQuery, maxDistance) <= maxDistance
    );
  });
}

function levenshteinDistance(a: string, b: string, limit: number): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = Array.from({ length: b.length + 1 }, () => 0);

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    let rowMinimum = current[0];

    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      rowMinimum = Math.min(rowMinimum, current[j]);
    }

    if (rowMinimum > limit) {
      return limit + 1;
    }

    previous.splice(0, previous.length, ...current);
  }

  return previous[b.length];
}

function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}
